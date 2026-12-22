import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import allowlistJson from './audit-allowlist.json';
import { ROOT } from './repo';

const Allowlist = z.array(
  z.strictObject({
    package: z.string().min(1),
    advisory: z.string().regex(/^GHSA(-[a-z0-9]{4}){3}$/),
    reason: z.string().min(20),
    reviewBy: z.iso.date(),
  }),
);

const Report = z.record(
  z.string(),
  z.array(z.object({ url: z.string(), severity: z.string(), vulnerable_versions: z.string() })),
);

const allowlist = Allowlist.parse(allowlistJson);
const audit = spawnSync('bun', ['audit', '--json'], { cwd: ROOT, encoding: 'utf8' });
if (audit.error) throw audit.error;
if (audit.stdout.trim() === '') {
  throw new Error(`bun audit returned no report: ${audit.stderr.trim()}`);
}

const advisories = Object.entries(Report.parse(JSON.parse(audit.stdout))).flatMap(([name, list]) =>
  list.map((advisory) => ({ name, id: advisory.url.split('/').at(-1), ...advisory })),
);
const isListed = (finding: (typeof advisories)[number]) =>
  allowlist.some((entry) => entry.package === finding.name && entry.advisory === finding.id);

const today = new Date().toISOString().slice(0, 10);
for (const entry of allowlist) {
  const label = `${entry.package} ${entry.advisory}`;
  if (!advisories.some(({ name, id }) => name === entry.package && id === entry.advisory)) {
    console.warn(`audit: ${label} no longer applies; remove it from the allowlist`);
  } else if (entry.reviewBy < today) {
    console.warn(`audit: ${label} was due for review on ${entry.reviewBy}`);
  }
}

const blocking = advisories.filter(
  (finding) => ['high', 'critical'].includes(finding.severity) && !isListed(finding),
);
for (const { name, severity, vulnerable_versions, url } of blocking) {
  console.error(`audit: ${name} ${severity} ${vulnerable_versions} ${url}`);
}
if (blocking.length > 0) {
  console.error('audit: run `bun audit fix`, or justify it in scripts/audit-allowlist.json');
  process.exit(1);
}
console.log('audit: no unlisted high or critical advisory');
