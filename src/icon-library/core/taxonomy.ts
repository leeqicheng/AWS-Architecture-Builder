/**
 * Naming enrichment for the generated catalogue.
 *
 * IMPORTANT: nothing in this file decides WHICH icons exist. Every icon and
 * every category is discovered from the official package. These tables only
 * (a) give known category folder slugs their official display names and merge
 * spelling differences between folders (e.g. `Management-Tools` vs
 * `Management-Governance`), and (b) add well-known abbreviations as search
 * aliases. Unknown categories and services are still included automatically
 * with a generated display name.
 */

export interface CategoryInfo {
  id: string;
  name: string;
  aliases: string[];
}

/** Raw folder slug (lower-cased) -> canonical category id. */
const CATEGORY_SLUG_SYNONYMS: Record<string, string> = {
  'management-tools': 'management-governance',
  'management-and-governance': 'management-governance',
  iot: 'internet-of-things',
  databases: 'database',
  'general-icons': 'general',
  general: 'general',
  'security-identity-compliance': 'security-identity',
  'networking-and-content-delivery': 'networking-content-delivery',
  'machine-learning': 'artificial-intelligence',
};

const CATEGORY_INFO: Record<string, { name: string; aliases?: string[] }> = {
  analytics: { name: 'Analytics' },
  'application-integration': { name: 'Application Integration' },
  'artificial-intelligence': {
    name: 'Artificial Intelligence',
    aliases: ['Machine Learning', 'AI', 'ML', 'AI/ML', 'Generative AI', 'GenAI'],
  },
  blockchain: { name: 'Blockchain' },
  'business-applications': { name: 'Business Applications' },
  'cloud-financial-management': { name: 'Cloud Financial Management', aliases: ['FinOps', 'Cost Management'] },
  compute: { name: 'Compute' },
  containers: { name: 'Containers' },
  'customer-enablement': { name: 'Customer Enablement' },
  'customer-experience': { name: 'Customer Experience' },
  database: { name: 'Database', aliases: ['Databases'] },
  'developer-tools': { name: 'Developer Tools' },
  'end-user-computing': { name: 'End User Computing', aliases: ['EUC'] },
  'front-end-web-mobile': { name: 'Front-End Web and Mobile', aliases: ['Frontend', 'Web and Mobile'] },
  games: { name: 'Games', aliases: ['Game Tech', 'Gaming'] },
  general: { name: 'General Resources', aliases: ['General Icons', 'General'] },
  'internet-of-things': { name: 'Internet of Things', aliases: ['IoT'] },
  'management-governance': {
    name: 'Management and Governance',
    aliases: ['Management Tools', 'Management & Governance'],
  },
  'media-services': { name: 'Media Services' },
  'migration-modernization': { name: 'Migration and Modernization', aliases: ['Migration and Transfer'] },
  'multicloud-and-hybrid': { name: 'Multicloud and Hybrid', aliases: ['Hybrid', 'Multicloud'] },
  'networking-content-delivery': {
    name: 'Networking and Content Delivery',
    aliases: ['Networking', 'Network', 'Content Delivery', 'CDN'],
  },
  'quantum-technologies': { name: 'Quantum Technologies', aliases: ['Quantum'] },
  robotics: { name: 'Robotics' },
  satellite: { name: 'Satellite', aliases: ['Space'] },
  'security-identity': {
    name: 'Security, Identity and Compliance',
    aliases: ['Security', 'Identity', 'Compliance', 'Security Identity & Compliance'],
  },
  serverless: { name: 'Serverless' },
  storage: { name: 'Storage' },
  'architecture-groups': { name: 'Architecture Groups', aliases: ['Groups', 'Boundaries', 'Containers (groups)'] },
};

export function slugify(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function humanize(token: string): string {
  return token.trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function canonicalCategoryId(rawSlug: string): string {
  const s = slugify(rawSlug);
  return CATEGORY_SLUG_SYNONYMS[s] ?? s;
}

export function categoryInfo(id: string): CategoryInfo {
  const known = CATEGORY_INFO[id];
  if (known) return { id, name: known.name, aliases: known.aliases ?? [] };
  // A category this table has never seen: include it with a generated name.
  const name = humanize(id).replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bAnd\b/g, 'and');
  return { id, name, aliases: [] };
}

/**
 * Abbreviations and alternative names. Each rule adds `alias` to any icon
 * whose normalised full name contains one of `phrases` (word-boundary match).
 * These are search synonyms, not a list of icons.
 */
export const ALIAS_RULES: Array<{ aliases: string[]; phrases: string[] }> = [
  { aliases: ['TGW'], phrases: ['transit gateway'] },
  { aliases: ['VPCE', 'PrivateLink', 'Interface Endpoint', 'Gateway Endpoint', 'Interface VPC Endpoint', 'Gateway VPC Endpoint'], phrases: ['vpc endpoints'] },
  { aliases: ['VPCE', 'Endpoint Service'], phrases: ['privatelink'] },
  { aliases: ['R53', 'DNS'], phrases: ['route 53'] },
  { aliases: ['Hosted Zone', 'Public Hosted Zone', 'Private Hosted Zone'], phrases: ['route 53 hosted zone'] },
  { aliases: ['Inbound Resolver Endpoint', 'Outbound Resolver Endpoint', 'Resolver Endpoint'], phrases: ['route 53 resolver'] },
  { aliases: ['NACL', 'Network ACL'], phrases: ['network access control list'] },
  { aliases: ['ENI'], phrases: ['elastic network interface'] },
  { aliases: ['ENA'], phrases: ['elastic network adapter'] },
  { aliases: ['EIP', 'Elastic IP'], phrases: ['elastic ip address'] },
  { aliases: ['IGW'], phrases: ['internet gateway'] },
  { aliases: ['NATGW', 'NAT GW', 'Private NAT Gateway'], phrases: ['nat gateway'] },
  { aliases: ['CGW'], phrases: ['customer gateway'] },
  { aliases: ['VGW', 'VPG', 'Virtual Private Gateway'], phrases: ['vpn gateway'] },
  { aliases: ['VPC Peering', 'PCX'], phrases: ['peering connection'] },
  { aliases: ['DX'], phrases: ['direct connect'] },
  { aliases: ['DXGW', 'Direct Connect Gateway'], phrases: ['direct connect gateway'] },
  { aliases: ['ALB'], phrases: ['application load balancer'] },
  { aliases: ['NLB'], phrases: ['network load balancer'] },
  { aliases: ['GWLB'], phrases: ['gateway load balancer'] },
  { aliases: ['CLB', 'ELB Classic'], phrases: ['classic load balancer'] },
  { aliases: ['ELB', 'Load Balancer', 'LB'], phrases: ['elastic load balancing'] },
  { aliases: ['CDN', 'CF'], phrases: ['cloudfront'] },
  { aliases: ['GA'], phrases: ['global accelerator'] },
  { aliases: ['VPC', 'Virtual Private Cloud'], phrases: ['virtual private cloud'] },
  { aliases: ['Lattice', 'VPC Lattice', 'Service Network'], phrases: ['vpc lattice'] },
  { aliases: ['Cloud WAN', 'Core Network'], phrases: ['cloud wan'] },
  { aliases: ['VPN', 'S2S VPN'], phrases: ['site to site vpn'] },
  { aliases: ['VPN'], phrases: ['client vpn', 'vpn connection'] },
  { aliases: ['NFW', 'Firewall'], phrases: ['network firewall'] },
  { aliases: ['Firewall Endpoint'], phrases: ['network firewall endpoints'] },
  { aliases: ['DNS Firewall'], phrases: ['resolver dns firewall'] },
  { aliases: ['Web Application Firewall'], phrases: ['waf'] },
  { aliases: ['FMS'], phrases: ['firewall manager'] },
  { aliases: ['AVA'], phrases: ['verified access'] },
  { aliases: ['S3'], phrases: ['simple storage service'] },
  { aliases: ['EBS'], phrases: ['elastic block store'] },
  { aliases: ['EFS'], phrases: ['elastic file system', 'efs'] },
  { aliases: ['EC2', 'VM', 'Virtual Machine', 'Instance'], phrases: ['amazon ec2'] },
  { aliases: ['AMI'], phrases: ['ec2 ami'] },
  { aliases: ['ASG'], phrases: ['auto scaling'] },
  { aliases: ['ECS'], phrases: ['elastic container service'] },
  { aliases: ['EKS', 'Kubernetes', 'K8s'], phrases: ['elastic kubernetes service', 'amazon eks'] },
  { aliases: ['ECR'], phrases: ['elastic container registry'] },
  { aliases: ['ROSA', 'OpenShift'], phrases: ['openshift'] },
  { aliases: ['RDS'], phrases: ['amazon rds', 'relational database service'] },
  { aliases: ['DDB', 'Dynamo'], phrases: ['dynamodb'] },
  { aliases: ['SQS', 'Queue'], phrases: ['simple queue service'] },
  { aliases: ['SNS', 'Topic'], phrases: ['simple notification service'] },
  { aliases: ['SES', 'Email'], phrases: ['simple email service'] },
  { aliases: ['SFN', 'State Machine'], phrases: ['step functions'] },
  { aliases: ['IAM'], phrases: ['identity and access management'] },
  { aliases: ['SSO', 'Identity Center'], phrases: ['iam identity center'] },
  { aliases: ['KMS', 'Encryption Key'], phrases: ['key management service'] },
  { aliases: ['ACM', 'TLS Certificate', 'SSL Certificate'], phrases: ['certificate manager'] },
  { aliases: ['SSM'], phrases: ['systems manager'] },
  { aliases: ['CW', 'Monitoring'], phrases: ['cloudwatch'] },
  { aliases: ['CFN', 'IaC'], phrases: ['cloudformation'] },
  { aliases: ['CDK', 'IaC'], phrases: ['cloud development kit'] },
  { aliases: ['MSK', 'Kafka'], phrases: ['managed streaming for apache kafka', 'amazon msk'] },
  { aliases: ['EMR', 'Hadoop', 'Spark'], phrases: ['amazon emr'] },
  { aliases: ['MQ'], phrases: ['amazon mq'] },
  { aliases: ['OU'], phrases: ['organizational unit'] },
  { aliases: ['Account'], phrases: ['organizations account', 'aws account'] },
  { aliases: ['Function', 'Serverless'], phrases: ['aws lambda'] },
  { aliases: ['GenAI', 'Foundation Model', 'LLM'], phrases: ['bedrock'] },
  { aliases: ['ML'], phrases: ['sagemaker'] },
  { aliases: ['DMS'], phrases: ['database migration service'] },
  { aliases: ['IPAM', 'VPC IP Address Manager'], phrases: ['ip address manager'] },
  { aliases: ['Glue'], phrases: ['aws glue'] },
  { aliases: ['On-Premises', 'On Prem', 'Data Centre', 'Data Center'], phrases: ['corporate data center'] },
];

/** Words ignored when generating acronyms. */
const ACRONYM_STOP = new Set(['and', 'of', 'for', 'on', 'the', 'to', 'in', 'with', 'a', 'an', 'by']);
const VENDOR_PREFIX = /^(amazon|aws)\s+/i;

export function normalizeForSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function acronym(phrase: string): string | null {
  const words = phrase
    .replace(VENDOR_PREFIX, '')
    .split(/[\s-]+/)
    .filter((w) => w && !ACRONYM_STOP.has(w.toLowerCase()));
  if (words.length < 2) return null;
  const a = words.map((w) => (/^\d/.test(w) ? w : w[0])).join('').toUpperCase();
  return a.length >= 2 && a.length <= 6 ? a : null;
}

/**
 * Abbreviations owned by a specific concept. An automatically generated
 * acronym that collides with one of these (e.g. "SG" for Storage Gateway vs
 * Security Group) is not added, so curated meanings rank first.
 */
const RESERVED_ABBREVIATIONS = new Set(
  [...ALIAS_RULES.flatMap((r) => r.aliases), 'SG', 'RT', 'TG', 'SN', 'RR', 'IPAM', 'AZ'].map((a) => a.toUpperCase()),
);

/** Generates aliases for an icon from its names. Deterministic and order-stable. */
export function generateAliases(parts: { name: string; fullName: string; service?: string; resource?: string }): string[] {
  const out = new Set<string>();
  const add = (s: string | null | undefined) => {
    if (!s) return;
    const t = s.trim();
    if (t && t.toLowerCase() !== parts.name.toLowerCase()) out.add(t);
  };
  add(parts.fullName);
  add(parts.fullName.replace(VENDOR_PREFIX, ''));
  add(parts.name.replace(VENDOR_PREFIX, ''));
  if (parts.service) {
    add(parts.service);
    add(parts.service.replace(VENDOR_PREFIX, ''));
  }
  const addAcronym = (a: string | null) => {
    if (a && !RESERVED_ABBREVIATIONS.has(a)) add(a);
  };
  addAcronym(acronym(parts.name));
  if (parts.resource) addAcronym(acronym(parts.resource));
  if (parts.service && !parts.resource) addAcronym(acronym(parts.service));
  // Parenthesised / embedded acronyms such as "Amazon Augmented AI A2I".
  const hay = ` ${normalizeForSearch(parts.fullName)} `;
  for (const rule of ALIAS_RULES) {
    if (rule.phrases.some((p) => hay.includes(` ${normalizeForSearch(p)} `))) rule.aliases.forEach(add);
  }
  return [...out];
}
