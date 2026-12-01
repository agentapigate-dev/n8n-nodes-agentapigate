import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srcDir = path.join(root, 'nodes', 'AgentApiGate');
const destDir = path.join(root, 'dist', 'nodes', 'AgentApiGate');

fs.mkdirSync(destDir, { recursive: true });
for (const asset of ['agentapigate.svg', 'AgentApiGate.node.json']) {
  fs.copyFileSync(path.join(srcDir, asset), path.join(destDir, asset));
}
