import { execSync } from 'node:child_process';

export default async function setup() {
  execSync('npm run db:seed', { stdio: 'ignore', cwd: process.cwd() });
}
