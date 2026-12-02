import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { loadCampaign, loadCatalog, type Diretriz, type Paths } from '@desdobrador/core';
import { buildJob, writeJob } from '../../../tools/layouts.js';

interface RunOptions {
  campanha: string;
  formatos: string;
  saida: string;
  inputs?: string;
  python?: string;
  somenteJob?: boolean;
  diretriz?: string;
  kv?: string;
  logo?: string;
}

function execute(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw new Error(`Não foi possível executar ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${basename(args[0] ?? command)} falhou (${result.signal ?? result.status}).`);
}

function requireFile(file: string, label: string) {
  if (!existsSync(file) || !statSync(file).isFile() || statSync(file).size === 0) {
    throw new Error(`${label}: arquivo ausente ou vazio em ${file}`);
  }
}

function adapter(root: string, app: string, job: string, output: string, selector: string, expected: string[]) {
  execute('zsh', [join(root, 'packages/adapters/run.sh'), app, job, selector], root);
  const log = readFileSync(join(output, `${app}.log`), 'utf8').split(/\r?\n/);
  const missing = expected.filter((id) => !log.includes(`${id}: ok`));
  const errors = log.filter((line) => /\bERRO\b/.test(line));
  if (errors.length || missing.length) {
    const detail = errors.join('\n') || `sem confirmação para: ${missing.join(', ')}`;
    throw new Error(`${app} falhou: ${detail}`);
  }
}

export function produce(paths: Paths, options: RunOptions) {
  if (!/^[a-z0-9-]+$/.test(options.campanha)) throw new Error('Identificador de campanha inválido.');
  const campaign = loadCampaign(paths, options.campanha);
  const kv = campaign.kvs.find((item) => item.aprovado);
  if (!kv) throw new Error('A campanha precisa de um KV aprovado em campaign.yaml.');
  if (!/^[a-z0-9-]+$/.test(kv.linha)) throw new Error('Identificador da linha criativa inválido.');
  const output = resolve(options.saida);
  const inputs = options.inputs ? resolve(options.inputs) : process.env.DESDOBRADOR_INPUTS ? paths.inputs : join(homedir(), 'Downloads');
  const psd = options.kv ? resolve(options.kv) : resolve(inputs, kv.arquivo);
  const python = options.python ?? 'python3';
  const catalog = loadCatalog(paths);
  const ids = options.formatos === 'diretrizes' ? [...new Set(Object.values(catalog.diretrizes))]
    : options.formatos === 'todos' ? catalog.formatos.map((format) => format.id)
    : [...new Set(options.formatos.split(',').map((id) => id.trim()))];
  const formats = ids.map((id) => {
    const format = catalog.formatos.find((item) => item.id === id);
    if (!format) throw new Error(`Formato desconhecido: ${id}`);
    return format;
  });
  const unsupported = formats.filter((format) => format.video || format.app === 'illustrator' || format.faca);
  if (!options.somenteJob && unsupported.length) {
    throw new Error(`Produção ainda indisponível para: ${unsupported.map((format) => format.id).join(', ')}. Selecione diretrizes ou formatos suportados.`);
  }
  if (!options.somenteJob && process.platform !== 'darwin') {
    throw new Error('A produção Adobe exige macOS. Use --somente-job para conferir a geometria a partir de um PSD ou de uma diretriz extraída.');
  }

  if (!options.diretriz || !options.somenteJob) requireFile(psd, 'KV aprovado');
  const scratch = mkdtempSync(join(tmpdir(), 'desdobrador-'));
  let lock: string | undefined;
  try {
    const extracted = options.diretriz ? resolve(options.diretriz) : join(scratch, 'diretriz.json');
    if (!options.diretriz) {
      execute(python, [join(paths.root, 'tools/diretriz.py'), psd, campaign.slug, kv.linha, '--saida', scratch, '--sem-png'], paths.root);
    }
    const source = JSON.parse(readFileSync(extracted, 'utf8')) as Diretriz;
    if (source.arquivo?.normalize('NFC') !== basename(psd).normalize('NFC')) {
      throw new Error('A diretriz informa um PSD diferente do KV aprovado.');
    }
    const logoName = kv.logo_impresso ? basename(kv.logo_impresso) : undefined;
    const siblingLogo = logoName ? resolve(psd, '..', logoName) : undefined;
    const logo = options.logo ? resolve(options.logo) : siblingLogo && existsSync(siblingLogo) ? siblingLogo : undefined;
    const job = buildJob({ ...paths, inputs }, campaign.slug, source, ids.join(','), output, logo);
    job.psd = psd;
    const print = job.pecas.filter((item) => item.tipo === 'impresso');
    if (!options.somenteJob && job.logo_impresso && print.some((item) => item.indesign.logo)) {
      requireFile(job.logo_impresso, 'Logo vetorial oficial');
    }

    mkdirSync(output, { recursive: true });

    const outputAbsolute = realpathSync(output);
    const lockPath = join(outputAbsolute, '.desdobrador-em-execucao');
    try {
      mkdirSync(lockPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      throw new Error(`Já existe uma execução nesta pasta: ${outputAbsolute}`);
    }
    lock = lockPath;
    const jobPath = join(outputAbsolute, options.somenteJob ? 'job_teste.json' : 'job.json');
    const board = join(outputAbsolute, `previa_${options.formatos.includes(',') ? 'lote' : options.formatos.trim()}.jpg`);
    const targets = options.somenteJob ? [jobPath] : [jobPath, board, ...ids.map((id) => join(outputAbsolute, id)), join(outputAbsolute, 'photoshop.log'), join(outputAbsolute, 'indesign.log')];
    const occupied = new Set(readdirSync(outputAbsolute).map((name) => name.normalize('NFC').toLowerCase()));
    const existing = targets.filter((target) => occupied.has(basename(target).normalize('NFC').toLowerCase()));
    if (existing.length) throw new Error(`Arquivos de outro lote já existem: ${existing.map((file) => basename(file)).join(', ')}. Use outra pasta ou mova o lote anterior.`);
    if (!options.somenteJob && print.length) {
      const preflight = join(scratch, 'preflight.json');
      writeFileSync(preflight, JSON.stringify({ ...job, saida: scratch }));
      adapter(paths.root, 'indesign', preflight, scratch, 'preflight', ['preflight']);
    }
    writeJob(jobPath, { ...job, saida: outputAbsolute });
    if (options.somenteJob) {
      console.log(`Job para inspeção: ${jobPath}`);
      return;
    }

    adapter(paths.root, 'photoshop', jobPath, outputAbsolute, 'todos', ids);
    if (print.length) adapter(paths.root, 'indesign', jobPath, outputAbsolute, 'todos', print.map((item) => item.id));

    for (const item of job.pecas) {
      const dir = join(outputAbsolute, item.id);
      const base = join(dir, item.base);
      requireFile(`${base}.psd`, item.id);
      if (item.tipo === 'impresso') {
        for (const suffix of ['.indd', '.idml', '.pdf', '_previa.png']) requireFile(base + suffix, item.id);
        if (!existsSync(join(dir, 'pacote')) || !readdirSync(join(dir, 'pacote')).length) throw new Error(`Pacote vazio: ${dir}`);
      } else {
        requireFile(base + '.png', item.id);
        for (const suffix of item.saidas.filter((out) => ['jpg', 'gif'].includes(out))) {
          requireFile(`${base}.${suffix}`, item.id);
        }
      }
    }
    execute(python, [join(paths.root, 'tools/previas.py'), jobPath, board], paths.root);
    console.log(`Prancha para aprovação: ${board}`);
  } finally {
    if (lock) rmSync(lock, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}
