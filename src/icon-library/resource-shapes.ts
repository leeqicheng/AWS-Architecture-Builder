/**
 * Labelled resource shapes for AWS components that have NO dedicated icon in
 * the official package (e.g. VPC Lattice listeners, Transit Gateway route
 * tables, security groups).
 *
 * These are deliberately NOT AWS artwork: a neutral, dashed, grey tile with a
 * line symbol, abbreviation and visible "SHAPE" tag, so they can never be mistaken
 * for official icons. The catalogue, the canvas and exports all mark them as
 * "Resource shape (not an official AWS icon)".
 */

export interface ResourceShapeDef {
  /** Stable id: `shape/<slug>`. */
  id: string;
  name: string;
  /** The AWS service / family the component belongs to. */
  family: string;
  abbr: string;
  glyph: Glyph;
  aliases: string[];
  /** Canonical category ids, so shapes appear under the right tabs and filters. */
  categories: string[];
}

const NET = ['networking-content-delivery'];
const SEC = ['security-identity', 'networking-content-delivery'];

const GLYPHS = {
  network: '<path d="m16 5 10 6v10l-10 6-10-6V11zM16 5v11m-10 5 10-5 10 5"/><circle cx="16" cy="16" r="2"/>',
  service: '<rect x="5" y="6" width="22" height="8" rx="2"/><rect x="5" y="18" width="22" height="8" rx="2"/><path d="M10 10h8m-8 12h8m4-12h1m-1 12h1"/>',
  association: '<path d="m14 18 4-4m-7 1-5 5a5 5 0 0 0 7 7l5-5m-4-12 5-5a5 5 0 0 1 7 7l-5 5"/>',
  vpcLink: '<rect x="3" y="6" width="10" height="20" rx="2" stroke-dasharray="2 2"/><rect x="20" y="11" width="9" height="10" rx="2"/><path d="M8 16h12m-4-4 4 4-4 4"/>',
  networkEndpoint: '<path d="m8 6 9 5v10l-9 5-5-3V9zM8 16h15"/><rect x="23" y="11" width="6" height="10" rx="1"/><path d="M29 16h2"/>',
  gateway: '<path d="M4 26h24M6 26v-7a10 10 0 0 1 20 0v7M13 26v-7a3 3 0 0 1 6 0v7M16 4v4"/>',
  configuration: '<path d="M8 4h11l5 5v19H8zm11 0v6h5M12 15h8m-8 5h8m-8 4h5"/>',
  configGroup: '<path d="M6 10V4h20v6M6 22v6h20v-6"/><rect x="3" y="11" width="7" height="10" rx="1"/><rect x="13" y="11" width="7" height="10" rx="1"/><rect x="23" y="11" width="6" height="10" rx="1"/>',
  configChild: '<rect x="4" y="4" width="12" height="8" rx="1"/><rect x="17" y="19" width="11" height="9" rx="1"/><path d="M10 12v11h7m-5-3 3 3-3 3"/>',
  resourceLink: '<path d="M12 5H4v14h8m-4-7h4m6 4h10v12H18zM10 16l10 6m-5-1 5 1-2-5"/>',
  resourceEndpoint: '<rect x="5" y="9" width="10" height="14" rx="2"/><path d="M2 16h3m10 0h5m-2-3 3 3-3 3"/><rect x="22" y="10" width="7" height="12" rx="1"/><path d="M24 14h3m-3 4h3"/>',
  targets: '<path d="M16 8v8M6 22v-6h20v6"/><rect x="12" y="3" width="8" height="5" rx="1"/><circle cx="6" cy="25" r="3"/><circle cx="16" cy="25" r="3"/><circle cx="26" cy="25" r="3"/><path d="M16 16v6"/>',
  listener: '<circle cx="16" cy="24" r="2"/><path d="M11 18a7 7 0 0 1 10 0M7 14a12 12 0 0 1 18 0M3 10a18 18 0 0 1 26 0"/>',
  rule: '<path d="m16 3 6 6-6 6-6-6zM16 15v3m-9 5v-5h18v5m-3 0 3 3 3-3m-24 0 3 3 3-3"/>',
  policy: '<path d="m16 4 9 4v8c0 6-4 9-9 12-5-3-9-6-9-12V8z"/><path d="m12 15 3 3 5-6"/>',
  logs: '<path d="M5 4h17v23H5zm4 6h8m-8 5h8m-8 5h5M23 15h6m-3-3 3 3-3 3"/>',
  health: '<path d="M16 27 5 16a6 6 0 0 1 9-8l2 2 2-2a6 6 0 0 1 9 8zM6 16h6l2-3 3 6 2-3h7"/>',
  provider: '<rect x="15" y="5" width="13" height="22" rx="2"/><path d="M18 11h7m-7 5h7m-7 5h7M15 16H3m0 0 4-4m-4 4 4 4"/>',
  consumer: '<rect x="3" y="8" width="16" height="13" rx="2"/><path d="M11 21v5m-4 0h8m16-10H19m0 0 4-4m-4 4 4 4"/>',
  routeTable: '<rect x="4" y="5" width="24" height="22" rx="2"/><path d="M4 11h24M12 11v16M7 17h2m-2 5h2m6-5h9m-9 5h9m-3-8 3 3-3 3"/>',
  connect: '<circle cx="7" cy="16" r="4"/><circle cx="25" cy="16" r="4"/><path d="M11 13h10m-10 6h10m-5-10 4 4-4 4m0-2-4 4 4 4"/>',
  core: '<circle cx="16" cy="16" r="6"/><circle cx="16" cy="3" r="2"/><circle cx="16" cy="29" r="2"/><circle cx="3" cy="16" r="2"/><circle cx="29" cy="16" r="2"/><path d="M16 5v5m0 12v5M5 16h5m12 0h5"/>',
  attachment: '<path d="M6 7h10v18H6zm10 6h7v6h-7m7-3h6M9 10v12"/>',
  subnet: '<rect x="4" y="4" width="24" height="24" rx="2" stroke-dasharray="3 2"/><rect x="10" y="10" width="5" height="5"/><rect x="18" y="17" width="5" height="5"/>',
  egress: '<path d="M4 5h12v22H4zM11 16h18m-5-5 5 5-5 5"/>',
  ipam: '<rect x="5" y="5" width="22" height="7" rx="1"/><path d="M16 12v6M8 22v-4h16v4"/><rect x="3" y="22" width="10" height="6" rx="1"/><rect x="19" y="22" width="10" height="6" rx="1"/>',
  resolver: '<path d="M4 5h15v22H4zM8 10h7m-7 5h7m-7 5h7m4-4h10m-4-4 4 4-4 4"/>',
  firewall: '<path d="M4 7h24v18H4zm0 6h24m-24 6h24M12 7v6m8 0v6m-8 0v6"/><path d="M21 24l2 2 5-6"/>',
} as const;

type Glyph = keyof typeof GLYPHS;

function def(family: string, name: string, abbr: string, glyph: Glyph, aliases: string[] = [], categories = NET): ResourceShapeDef {
  const id = `shape/${(family + '-' + name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  return { id, name, family, abbr, glyph, aliases, categories };
}

export const RESOURCE_SHAPES: ResourceShapeDef[] = [
  // Amazon VPC Lattice
  def('Amazon VPC Lattice', 'Service Network', 'SN', 'network', ['Lattice Service Network', 'VPC Lattice Service Network']),
  def('Amazon VPC Lattice', 'Service', 'SVC', 'service', ['Lattice Service', 'VPC Lattice Service']),
  def('Amazon VPC Lattice', 'Service Network Association', 'SNA', 'association', ['Lattice Association', 'Service Association', 'Service Network Service Association']),
  def('Amazon VPC Lattice', 'Service Network VPC Association', 'SNVA', 'vpcLink', ['Lattice VPC Association', 'VPC Association']),
  def('Amazon VPC Lattice', 'Service Network VPC Endpoint', 'SNE', 'networkEndpoint', ['Lattice VPC Endpoint', 'VPCE', 'Service Network Endpoint']),
  def('Amazon VPC Lattice', 'Resource Gateway', 'RGW', 'gateway', ['Lattice Resource Gateway']),
  def('Amazon VPC Lattice', 'Resource Configuration', 'RC', 'configuration', ['Lattice Resource Configuration', 'Resource Config', 'Single Resource Configuration', 'ARN Resource Configuration']),
  def('Amazon VPC Lattice', 'Resource Endpoint', 'RE', 'resourceEndpoint', ['Lattice Resource Endpoint', 'Resource VPC Endpoint', 'VPCE']),
  def('Amazon VPC Lattice', 'Target Group', 'TG', 'targets', ['Lattice Target Group', 'Target Group']),
  def('Amazon VPC Lattice', 'Listener', 'LSN', 'listener', ['Lattice Listener']),
  def('Amazon VPC Lattice', 'Listener Rule', 'RULE', 'rule', ['Lattice Listener Rule', 'Routing Rule']),
  def('Amazon VPC Lattice', 'Authentication Policy', 'AUTH', 'policy', ['Auth Policy', 'Lattice Auth Policy', 'IAM Auth Policy'], SEC),
  def('Amazon VPC Lattice', 'Service Network Resource Association', 'SRA', 'resourceLink', ['Lattice Resource Association', 'Resource Configuration Association']),
  def('Amazon VPC Lattice', 'Resource Configuration Group', 'RCG', 'configGroup', ['Group Resource Configuration', 'Lattice Resource Group']),
  def('Amazon VPC Lattice', 'Resource Configuration Child', 'RCC', 'configChild', ['Child Resource Configuration', 'Lattice Child Resource']),
  def('Amazon VPC Lattice', 'Access Log Subscription', 'LOG', 'logs', ['Lattice Access Logs', 'Service Network Monitoring']),
  def('Amazon VPC Lattice', 'Target Group Health Check', 'HC', 'health', ['Lattice Health Check', 'Health Checks']),
  // AWS PrivateLink
  def('AWS PrivateLink', 'Service Provider', 'PROV', 'provider', ['PrivateLink Provider', 'Endpoint Service Provider']),
  def('AWS PrivateLink', 'Service Consumer', 'CONS', 'consumer', ['PrivateLink Consumer', 'Endpoint Consumer']),
  // AWS Transit Gateway
  def('AWS Transit Gateway', 'Transit Gateway Route Table', 'TGW RT', 'routeTable', ['TGW Route Table', 'TGW RT']),
  def('AWS Transit Gateway', 'Transit Gateway Connect', 'TGW C', 'connect', ['TGW Connect', 'Connect Attachment', 'GRE']),
  // Elastic Load Balancing
  def('Elastic Load Balancing', 'Target Group', 'TG', 'targets', ['ELB Target Group', 'ALB Target Group', 'NLB Target Group']),
  // AWS Cloud WAN
  def('AWS Cloud WAN', 'Core Network', 'CORE', 'core', ['Cloud WAN Core Network', 'Global Network']),
  def('AWS Cloud WAN', 'Network Attachment', 'ATT', 'attachment', ['Cloud WAN Attachment', 'Core Network Attachment']),
  // Amazon VPC
  def('Amazon VPC', 'Isolated Subnet', 'ISO', 'subnet', ['Isolated', 'Air-gapped Subnet']),
  def('Amazon VPC', 'Egress-Only Internet Gateway', 'EIGW', 'egress', ['EIGW', 'Egress Only IGW', 'IPv6 Egress']),
  def('Amazon VPC', 'Route Table', 'RT', 'routeTable', ['Routing Table', 'Subnet Route Table']),
  def('Amazon VPC', 'Security Group', 'SG', 'policy', ['SG', 'Instance Firewall'], SEC),
  def('Amazon VPC', 'VPC IP Address Manager', 'IPAM', 'ipam', ['IPAM', 'IP Address Manager', 'IPAM Pool']),
  // Amazon Route 53
  def('Amazon Route 53', 'Resolver Rule', 'RR', 'resolver', ['Forwarding Rule', 'R53 Resolver Rule', 'Route 53 Resolver Rule']),
  // AWS Network Firewall
  def('AWS Network Firewall', 'Firewall Policy', 'FWP', 'firewall', ['Network Firewall Policy', 'NFW Policy'], SEC),
];

const SHAPE_FILL = '#F4F5F7';
const SHAPE_STROKE = '#5F6B7A';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Neutral, clearly non-AWS artwork for a resource shape (64x64). */
export function resourceShapeSvg(shape: Pick<ResourceShapeDef, 'abbr' | 'name' | 'glyph'>): string {
  const abbr = esc(shape.abbr);
  const fs = abbr.length <= 4 ? 10 : 8;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
    `<title>Resource shape (not an official AWS icon): ${esc(shape.name)}</title>` +
    `<rect x="2" y="2" width="60" height="60" rx="8" fill="${SHAPE_FILL}" stroke="${SHAPE_STROKE}" stroke-width="2" stroke-dasharray="5 3"/>` +
    `<g transform="translate(16 5)" fill="none" stroke="${SHAPE_STROKE}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[shape.glyph]}</g>` +
    `<text x="32" y="43" font-family="Arial, Helvetica, sans-serif" font-size="${fs}" font-weight="700" fill="${SHAPE_STROKE}" text-anchor="middle" dominant-baseline="middle">${abbr}</text>` +
    `<rect x="12" y="50" width="40" height="9" rx="2" fill="${SHAPE_STROKE}"/>` +
    `<text x="32" y="55.5" font-family="Arial, Helvetica, sans-serif" font-size="6.5" font-weight="700" fill="#fff" text-anchor="middle" dominant-baseline="middle" letter-spacing="0.6">SHAPE</text>` +
    `</svg>`
  );
}
