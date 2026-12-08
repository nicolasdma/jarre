import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as dotenv from 'dotenv';
import { dataForService } from '../src/data';
import {
  auditCurriculumTemplate,
  buildCoreCurriculumTemplate,
  hasBlockingCurriculumIssues,
} from '../src/lib/curriculum/template';

dotenv.config({ path: '.env.local' });

const outputArg = process.argv.find((arg) => arg.startsWith('--out='));
const outputPath = outputArg
  ? outputArg.replace('--out=', '')
  : 'docs/curriculum/core-template.v1.json';
const strictMode = process.argv.includes('--strict');

async function main() {
  // The deployment of NEXT_PUBLIC_CONVEX_URL, with JARRE_SERVICE_KEY (src/data).
  const template = await buildCoreCurriculumTemplate(dataForService(), 'ai', 'service');
  const audit = auditCurriculumTemplate(template);

  const resolvedOutput = path.resolve(outputPath);
  const resolvedAuditOutput = resolvedOutput.replace(/\.json$/i, '.audit.json');

  await mkdir(path.dirname(resolvedOutput), { recursive: true });
  await writeFile(resolvedOutput, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
  await writeFile(resolvedAuditOutput, `${JSON.stringify(audit, null, 2)}\n`, 'utf8');

  console.log(`Template exported: ${resolvedOutput}`);
  console.log(`Audit exported:    ${resolvedAuditOutput}`);

  if (strictMode && hasBlockingCurriculumIssues(audit)) {
    console.error('Blocking curriculum issues detected. Export completed, but strict mode failed.');
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Template export failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
