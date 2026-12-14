/**
 * Labelled resource shapes for AWS components that have NO dedicated icon in
 * the official package (e.g. VPC Lattice listeners, Transit Gateway route
 * tables, security groups).
 *
 * These are deliberately NOT AWS artwork: a neutral, dashed, grey tile with a
 * text abbreviation and a visible "SHAPE" tag, so they can never be mistaken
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
  aliases: string[];
  /** Canonical category ids, so shapes appear under the right tabs and filters. */
  categories: string[];
}

const NET = ['networking-content-delivery'];
const SEC = ['security-identity', 'networking-content-delivery'];

function def(family: string, name: string, abbr: string, aliases: string[] = [], categories = NET): ResourceShapeDef {
  const id = `shape/${(family + '-' + name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  return { id, name, family, abbr, aliases, categories };
}

export const RESOURCE_SHAPES: ResourceShapeDef[] = [
  // Amazon VPC Lattice
  def('Amazon VPC Lattice', 'Service Network', 'SN', ['Lattice Service Network', 'VPC Lattice Service Network']),
  def('Amazon VPC Lattice', 'Service', 'SVC', ['Lattice Service', 'VPC Lattice Service']),
  def('Amazon VPC Lattice', 'Service Network Association', 'SNA', ['Lattice Association', 'Service Association']),
  def('Amazon VPC Lattice', 'Service Network VPC Association', 'SNVA', ['Lattice VPC Association', 'VPC Association']),
  def('Amazon VPC Lattice', 'Service Network VPC Endpoint', 'SNE', ['Lattice VPC Endpoint', 'VPCE', 'Service Network Endpoint']),
  def('Amazon VPC Lattice', 'Resource Gateway', 'RGW', ['Lattice Resource Gateway']),
  def('Amazon VPC Lattice', 'Resource Configuration', 'RC', ['Lattice Resource Configuration', 'Resource Config']),
  def('Amazon VPC Lattice', 'Resource Endpoint', 'RE', ['Lattice Resource Endpoint', 'Resource VPC Endpoint', 'VPCE']),
  def('Amazon VPC Lattice', 'Target Group', 'TG', ['Lattice Target Group', 'Target Group']),
  def('Amazon VPC Lattice', 'Listener', 'LSN', ['Lattice Listener']),
  def('Amazon VPC Lattice', 'Listener Rule', 'RULE', ['Lattice Listener Rule', 'Routing Rule']),
  def('Amazon VPC Lattice', 'Authentication Policy', 'AUTH', ['Auth Policy', 'Lattice Auth Policy', 'IAM Auth Policy'], SEC),
  // AWS PrivateLink
  def('AWS PrivateLink', 'Service Provider', 'PROV', ['PrivateLink Provider', 'Endpoint Service Provider']),
  def('AWS PrivateLink', 'Service Consumer', 'CONS', ['PrivateLink Consumer', 'Endpoint Consumer']),
  // AWS Transit Gateway
  def('AWS Transit Gateway', 'Transit Gateway Route Table', 'TGW RT', ['TGW Route Table', 'TGW RT']),
  def('AWS Transit Gateway', 'Transit Gateway Connect', 'TGW C', ['TGW Connect', 'Connect Attachment', 'GRE']),
  // Elastic Load Balancing
  def('Elastic Load Balancing', 'Target Group', 'TG', ['ELB Target Group', 'ALB Target Group', 'NLB Target Group']),
  // AWS Cloud WAN
  def('AWS Cloud WAN', 'Core Network', 'CORE', ['Cloud WAN Core Network', 'Global Network']),
  def('AWS Cloud WAN', 'Network Attachment', 'ATT', ['Cloud WAN Attachment', 'Core Network Attachment']),
  // Amazon VPC
  def('Amazon VPC', 'Isolated Subnet', 'ISO', ['Isolated', 'Air-gapped Subnet']),
  def('Amazon VPC', 'Egress-Only Internet Gateway', 'EIGW', ['EIGW', 'Egress Only IGW', 'IPv6 Egress']),
  def('Amazon VPC', 'Route Table', 'RT', ['Routing Table', 'Subnet Route Table']),
  def('Amazon VPC', 'Security Group', 'SG', ['SG', 'Instance Firewall'], SEC),
  def('Amazon VPC', 'VPC IP Address Manager', 'IPAM', ['IPAM', 'IP Address Manager', 'IPAM Pool']),
  // Amazon Route 53
  def('Amazon Route 53', 'Resolver Rule', 'RR', ['Forwarding Rule', 'R53 Resolver Rule', 'Route 53 Resolver Rule']),
  // AWS Network Firewall
  def('AWS Network Firewall', 'Firewall Policy', 'FWP', ['Network Firewall Policy', 'NFW Policy'], SEC),
];

const SHAPE_FILL = '#F4F5F7';
const SHAPE_STROKE = '#5F6B7A';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Neutral, clearly non-AWS artwork for a resource shape (64x64). */
export function resourceShapeSvg(shape: Pick<ResourceShapeDef, 'abbr' | 'name'>): string {
  const abbr = esc(shape.abbr);
  const fs = abbr.length <= 2 ? 22 : abbr.length <= 4 ? 16 : 12;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
    `<title>Resource shape (not an official AWS icon): ${esc(shape.name)}</title>` +
    `<rect x="2" y="2" width="60" height="60" rx="8" fill="${SHAPE_FILL}" stroke="${SHAPE_STROKE}" stroke-width="2" stroke-dasharray="5 3"/>` +
    `<text x="32" y="36" font-family="Arial, Helvetica, sans-serif" font-size="${fs}" font-weight="700" fill="${SHAPE_STROKE}" text-anchor="middle" dominant-baseline="middle">${abbr}</text>` +
    `<rect x="12" y="50" width="40" height="9" rx="2" fill="${SHAPE_STROKE}"/>` +
    `<text x="32" y="55.5" font-family="Arial, Helvetica, sans-serif" font-size="6.5" font-weight="700" fill="#fff" text-anchor="middle" dominant-baseline="middle" letter-spacing="0.6">SHAPE</text>` +
    `</svg>`
  );
}
