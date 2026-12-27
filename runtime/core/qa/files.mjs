import * as fs from 'node:fs';
import * as path from 'node:path';

export function defaultMatrixPath(cwd = process.cwd()) {
  return path.join(path.resolve(cwd), '.gstack', 'qa-matrix.json');
}

export function loadMatrix(matrixFile) {
  if (!fs.existsSync(matrixFile)) {
    throw new Error(`QA matrix not found at ${matrixFile}. Run @test-designer to create and seal it first.`);
  }
  return JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
}

export function saveMatrix(matrixFile, matrix) {
  fs.mkdirSync(path.dirname(matrixFile), { recursive: true });
  fs.writeFileSync(matrixFile, JSON.stringify(matrix, null, 2) + '\n', 'utf8');
}

export function renderMarkdownPlan(matrix) {
  const lines = [
    `# Exhaustive QA Test Plan — ${matrix.project || 'Project'}`,
    '',
    `- **Sealed At**: \`${matrix.sealedAt || 'UNSEALED'}\``,
    `- **Design Integrity Hash**: \`${matrix.designHash || 'NONE'}\``,
    `- **Total Test Cases**: **${(matrix.cases || []).length}**`,
    '',
    '| ID | Surface / Route | UI Button / Feature / Endpoint | Category | Expected Outcome | Local | Server |',
    '| :--- | :--- | :--- | :--- | :--- | :---: | :---: |',
  ];
  for (const c of matrix.cases || []) {
    const loc = matrix.results?.local?.[c.id]?.status || 'UNTESTED';
    const srv = matrix.results?.server?.[c.id]?.status || 'UNTESTED';
    const esc = (s) => String(s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    lines.push(
      `| \`${c.id}\` | ${esc(c.surface)} | ${esc(c.element)} — ${esc(c.title)} | \`${c.category}\` | ${esc(c.expected)} | **${loc}** | **${srv}** |`
    );
  }
  lines.push('');
  return lines.join('\n');
}
