/**
 * Architecture group (boundary) presets.
 *
 * - Every official group icon in the installed package automatically becomes
 *   a boundary preset (unknown future group icons get a neutral default style).
 * - Additional configurable boundaries cover the remaining architecture zones.
 *   They reuse an official AWS service/resource icon as the header icon where
 *   one exists (e.g. EKS cluster -> Amazon EKS icon) or have no icon at all.
 *   No AWS-style artwork is fabricated.
 */
import type { IconEntry } from './core/types.ts';

export interface BoundaryStyle {
  stroke: string;
  fill: string;
  dash: string; // '' for solid
  labelColor: string;
  strokeWidth: number;
  /** Where the title stands: at the left and the top unless set. */
  labelAlign?: 'center';
  labelValign?: 'middle';
}

export type BoundaryIconSource = 'official-group-icon' | 'official-service-icon' | 'none';

export interface BoundaryPreset {
  id: string; // `boundary/<slug>`
  name: string;
  /** Default label when placed on the canvas. */
  label: string;
  aliases: string[];
  style: BoundaryStyle;
  /** Header icon (catalogue icon id); resolved against the installed library. */
  iconId?: string;
  iconSource: BoundaryIconSource;
  categories: string[];
  defaultSize: { w: number; h: number };
}

const S = (stroke: string, fill = 'none', dash = '', labelColor = stroke, strokeWidth = 2): BoundaryStyle => ({ stroke, fill, dash, labelColor, strokeWidth });

/** Styles for official group icons, keyed by the group icon slug (AWS architecture-diagram guidelines). */
const OFFICIAL_GROUP_STYLES: Record<string, { style: BoundaryStyle; label?: string; aliases?: string[]; categories?: string[] }> = {
  'aws-cloud': { style: S('#242F3E'), aliases: ['AWS Cloud'] },
  'aws-cloud-logo': { style: S('#242F3E'), aliases: ['AWS Cloud'] },
  region: { style: S('#00A4A6', 'none', '6 4'), aliases: ['AWS Region'] },
  'aws-account': { style: S('#E7157B'), aliases: ['Account'] },
  'virtual-private-cloud-vpc': { style: S('#8C4FFF'), label: 'VPC', aliases: ['VPC'], categories: ['networking-content-delivery'] },
  'private-subnet': { style: S('#00A4A6', '#E6F6F7'), aliases: ['Private Subnet'], categories: ['networking-content-delivery'] },
  'public-subnet': { style: S('#7AA116', '#F2F6E8'), aliases: ['Public Subnet'], categories: ['networking-content-delivery'] },
  'auto-scaling-group': { style: S('#ED7100', 'none', '6 4'), aliases: ['ASG'] },
  'corporate-data-center': { style: S('#7D8998'), aliases: ['On-Premises Data Centre', 'On-Premises', 'Data Center'] },
  'server-contents': { style: S('#7D8998') },
  'ec2-instance-contents': { style: S('#ED7100') },
  'spot-fleet': { style: S('#ED7100') },
  'aws-iot-greengrass-deployment': { style: S('#7AA116') },
};
const DEFAULT_GROUP_STYLE = S('#7D8998', 'none', '6 4');

const NET = ['architecture-groups', 'networking-content-delivery'];
const SEC = ['architecture-groups', 'security-identity'];
const ENT = ['architecture-groups', 'enterprise'];

interface ExtraDef {
  slug: string;
  name: string;
  style: BoundaryStyle;
  /** Candidate catalogue ids for the header icon (first one installed wins). */
  icon?: string[];
  aliases?: string[];
  categories?: string[];
}

/** Configurable boundaries beyond the official group icons. */
const EXTRA_BOUNDARIES: ExtraDef[] = [
  { slug: 'aws-organization', name: 'AWS Organization', style: S('#E7157B', 'none', '6 4'), icon: ['aws/service/aws-organizations'], aliases: ['Organization', 'Org'] },
  { slug: 'organizational-unit', name: 'Organizational Unit', style: S('#E7157B', 'none', '3 3'), icon: ['aws/resource/aws-organizations.organizational-unit'], aliases: ['OU'] },
  { slug: 'availability-zone', name: 'Availability Zone', style: S('#00A4A6', 'none', '4 4'), aliases: ['AZ'] , categories: NET },
  { slug: 'isolated-subnet', name: 'Isolated Subnet', style: S('#5F6B7A', '#F1F3F5'), aliases: ['Isolated'], categories: NET },
  { slug: 'security-group', name: 'Security Group', style: S('#DD344C', 'none', ''), aliases: ['SG'], categories: SEC },
  { slug: 'vpc-lattice-service-network', name: 'VPC Lattice Service Network', style: S('#8C4FFF', 'none', '6 4'), icon: ['aws/service/amazon-vpc-lattice'], aliases: ['Lattice', 'Service Network'], categories: NET },
  { slug: 'transit-gateway-network', name: 'Transit Gateway Network', style: S('#8C4FFF', 'none', '6 4'), icon: ['aws/service/aws-transit-gateway'], aliases: ['TGW Network', 'TGW'], categories: NET },
  { slug: 'cloud-wan-network-segment', name: 'Cloud WAN Network Segment', style: S('#8C4FFF', 'none', '3 3'), icon: ['aws/resource/aws-cloud-wan.segment-network'], aliases: ['Cloud WAN Segment', 'Network Segment'], categories: NET },
  { slug: 'aws-outposts', name: 'AWS Outposts', style: S('#ED7100'), icon: ['aws/service/aws-outposts-family', 'aws/service/aws-outposts-rack'], aliases: ['Outpost'] },
  { slug: 'eks-cluster', name: 'EKS Cluster', style: S('#ED7100', 'none', '6 4'), icon: ['aws/service/amazon-elastic-kubernetes-service'], aliases: ['Kubernetes Cluster', 'K8s Cluster', 'EKS'] },
  { slug: 'ecs-cluster', name: 'ECS Cluster', style: S('#ED7100', 'none', '6 4'), icon: ['aws/service/amazon-elastic-container-service'], aliases: ['ECS'] },
  { slug: 'openshift-cluster', name: 'OpenShift Cluster', style: S('#ED7100', 'none', '6 4'), icon: ['aws/service/red-hat-openshift-service-on-aws'], aliases: ['ROSA', 'OpenShift'] },
  { slug: 'kubernetes-namespace', name: 'Kubernetes Namespace', style: S('#7D8998', 'none', '3 3'), aliases: ['Namespace', 'K8s Namespace'] },
  { slug: 'corporate-network', name: 'Corporate Network', style: S('#7D8998', 'none', '6 4'), icon: ['aws/general/office-building'], aliases: ['Enterprise Network', 'WAN', 'LAN'], categories: ENT },
  { slug: 'security-zone', name: 'Security Zone', style: S('#DD344C', 'none', '6 4'), aliases: ['Trust Zone'], categories: [...SEC, 'enterprise'] },
  { slug: 'dmz', name: 'DMZ', style: S('#DD344C', '#FDF1F3', '6 4'), aliases: ['Demilitarized Zone', 'Perimeter Network'], categories: [...SEC, 'enterprise'] },
  { slug: 'shared-services', name: 'Shared Services', style: S('#147EBA', 'none', '6 4'), aliases: ['Shared Services Zone'], categories: ENT },
  { slug: 'management-zone', name: 'Management Zone', style: S('#E7157B', 'none', '6 4'), aliases: ['Management Network'], categories: ENT },
  { slug: 'application-zone', name: 'Application Zone', style: S('#ED7100', 'none', '6 4'), aliases: ['App Tier', 'Application Tier'], categories: ENT },
  { slug: 'database-zone', name: 'Database Zone', style: S('#C925D1', 'none', '6 4'), aliases: ['Data Tier', 'DB Tier'], categories: ENT },
  { slug: 'custom-boundary', name: 'Custom Boundary', style: S('#7D8998', 'none', '6 4'), aliases: ['Generic Group', 'Boundary', 'Group'], categories: ['architecture-groups'] },
];

export function boundaryPresets(icons: Map<string, IconEntry> | ((id: string) => boolean)): BoundaryPreset[] {
  const has = typeof icons === 'function' ? icons : (id: string) => icons.has(id);
  const list: Iterable<IconEntry> = typeof icons === 'function' ? [] : icons.values();
  const presets: BoundaryPreset[] = [];
  // 1. Every official group icon -> preset (automatic for future group icons).
  for (const icon of list) {
    if (icon.kind !== 'group' || icon.status === 'legacy') continue;
    const slug = icon.id.split('/').pop()!;
    const known = OFFICIAL_GROUP_STYLES[slug];
    presets.push({
      id: `boundary/${slug}`,
      name: icon.name,
      label: known?.label ?? icon.name,
      aliases: [...(known?.aliases ?? []), ...icon.aliases],
      style: known?.style ?? DEFAULT_GROUP_STYLE,
      iconId: icon.id,
      iconSource: 'official-group-icon',
      categories: ['architecture-groups', ...(known?.categories ?? [])],
      defaultSize: { w: 480, h: 320 },
    });
  }
  // 2. Additional configurable boundaries.
  for (const e of EXTRA_BOUNDARIES) {
    const iconId = e.icon?.find(has);
    presets.push({
      id: `boundary/${e.slug}`,
      name: e.name,
      label: e.name,
      aliases: e.aliases ?? [],
      style: e.style,
      ...(iconId ? { iconId } : {}),
      iconSource: iconId ? 'official-service-icon' : 'none',
      categories: e.categories ?? ['architecture-groups'],
      defaultSize: { w: 420, h: 280 },
    });
  }
  return presets;
}

/** Names required by the specification; verified by tests and the audit. */
export const REQUIRED_BOUNDARIES = [
  'AWS Cloud', 'AWS Organization', 'Organizational Unit', 'AWS Account', 'Region', 'Availability Zone', 'VPC',
  'Public Subnet', 'Private Subnet', 'Isolated Subnet', 'Security Group', 'VPC Lattice Service Network',
  'Transit Gateway Network', 'Cloud WAN Network Segment', 'Auto Scaling Group', 'AWS Outposts', 'EKS Cluster',
  'ECS Cluster', 'OpenShift Cluster', 'Kubernetes Namespace', 'On-Premises Data Centre', 'Corporate Network',
  'Security Zone', 'DMZ', 'Shared Services', 'Management Zone', 'Application Zone', 'Database Zone', 'Custom Boundary',
];
