/**
 * Mandatory component verification list (specification section 4).
 *
 * This is NOT the catalogue - the catalogue is generated from the official
 * package. This list states, for each mandatory component, which installed
 * catalogue item represents it, so tests and the audit can prove availability:
 *
 *  - `official`: a dedicated official AWS icon exists for the component.
 *  - `shared`:   no dedicated icon; the official icon of its resource family
 *                is the AWS-documented representation (e.g. all VPC endpoint
 *                types use the official "VPC Endpoints" icon).
 *  - `shape`:    no official icon; a clearly labelled resource shape is used.
 *
 * If a future package renames or drops one of the referenced icons, the
 * verification fails loudly instead of silently degrading.
 */

export interface RequiredComponent {
  family: string;
  name: string;
  representation: 'official' | 'shared' | 'shape';
  /** Catalogue id (official icon id or `shape/...`). */
  itemId: string;
  /** A search query that must find `itemId` (defaults to `name`). */
  query?: string;
}

const o = (family: string, name: string, itemId: string, query?: string): RequiredComponent => ({ family, name, representation: 'official', itemId, query });
const sh = (family: string, name: string, itemId: string, query?: string): RequiredComponent => ({ family, name, representation: 'shared', itemId, query });
const sp = (family: string, name: string, itemId: string, query?: string): RequiredComponent => ({ family, name, representation: 'shape', itemId, query });

const LAT = 'Amazon VPC Lattice';
const PL = 'AWS PrivateLink';
const TGW = 'AWS Transit Gateway';
const WAN = 'AWS Cloud WAN';
const VPC = 'Amazon VPC';
const R53 = 'Amazon Route 53';
const NS = 'AWS Network Security';
const LB = 'Load Balancing and Hybrid Connectivity';

const ENDPOINTS = 'aws/resource/amazon-vpc.endpoints';
const TGW_ATT = 'aws/resource/aws-transit-gateway.attachment';
const RESOLVER = 'aws/resource/amazon-route-53.resolver';
const HZ = 'aws/resource/amazon-route-53-hosted-zone';

export const REQUIRED_COMPONENTS: RequiredComponent[] = [
  o(LAT, 'VPC Lattice', 'aws/service/amazon-vpc-lattice'),
  sp(LAT, 'Service Network', 'shape/amazon-vpc-lattice-service-network'),
  sp(LAT, 'Service', 'shape/amazon-vpc-lattice-service', 'Lattice Service'),
  sp(LAT, 'Service Network Association', 'shape/amazon-vpc-lattice-service-network-association'),
  sp(LAT, 'Service Network VPC Association', 'shape/amazon-vpc-lattice-service-network-vpc-association'),
  sp(LAT, 'Service Network VPC Endpoint', 'shape/amazon-vpc-lattice-service-network-vpc-endpoint'),
  sp(LAT, 'Resource Gateway', 'shape/amazon-vpc-lattice-resource-gateway'),
  sp(LAT, 'Resource Configuration', 'shape/amazon-vpc-lattice-resource-configuration'),
  sp(LAT, 'Resource Endpoint', 'shape/amazon-vpc-lattice-resource-endpoint'),
  sp(LAT, 'Target Group', 'shape/amazon-vpc-lattice-target-group', 'Lattice Target Group'),
  sp(LAT, 'Listener', 'shape/amazon-vpc-lattice-listener', 'Lattice Listener'),
  sp(LAT, 'Listener Rule', 'shape/amazon-vpc-lattice-listener-rule'),
  sp(LAT, 'Authentication Policy', 'shape/amazon-vpc-lattice-authentication-policy'),
  sp(LAT, 'Service Network Resource Association', 'shape/amazon-vpc-lattice-service-network-resource-association'),
  sp(LAT, 'Resource Configuration Group', 'shape/amazon-vpc-lattice-resource-configuration-group'),
  sp(LAT, 'Resource Configuration Child', 'shape/amazon-vpc-lattice-resource-configuration-child'),
  sp(LAT, 'Access Log Subscription', 'shape/amazon-vpc-lattice-access-log-subscription', 'Lattice Access Logs'),
  sp(LAT, 'Target Group Health Check', 'shape/amazon-vpc-lattice-target-group-health-check', 'Lattice Health Check'),

  sh(PL, 'Interface VPC Endpoint', ENDPOINTS),
  sh(PL, 'Gateway VPC Endpoint', ENDPOINTS),
  sh(PL, 'Gateway Load Balancer Endpoint', ENDPOINTS, 'VPC Endpoints'),
  sh(PL, 'Resource VPC Endpoint', ENDPOINTS, 'VPC Endpoints'),
  sp(PL, 'Service Network VPC Endpoint', 'shape/amazon-vpc-lattice-service-network-vpc-endpoint'),
  sh(PL, 'Endpoint Service', 'aws/service/aws-privatelink'),
  sp(PL, 'Service Provider', 'shape/aws-privatelink-service-provider'),
  sp(PL, 'Service Consumer', 'shape/aws-privatelink-service-consumer'),

  o(TGW, 'Transit Gateway', 'aws/service/aws-transit-gateway'),
  sh(TGW, 'VPC Attachment', TGW_ATT, 'Transit Gateway Attachment'),
  sh(TGW, 'VPN Attachment', TGW_ATT, 'TGW Attachment'),
  sh(TGW, 'Direct Connect Gateway Attachment', TGW_ATT, 'TGW Attachment'),
  sh(TGW, 'Peering Attachment', TGW_ATT, 'TGW Attachment'),
  sp(TGW, 'Transit Gateway Route Table', 'shape/aws-transit-gateway-transit-gateway-route-table'),
  sp(TGW, 'Transit Gateway Connect', 'shape/aws-transit-gateway-transit-gateway-connect'),

  o(WAN, 'Cloud WAN', 'aws/service/aws-cloud-wan'),
  sp(WAN, 'Core Network', 'shape/aws-cloud-wan-core-network'),
  o(WAN, 'Core Network Edge', 'aws/resource/aws-cloud-wan.core-network-edge'),
  o(WAN, 'Network Segment', 'aws/resource/aws-cloud-wan.segment-network', 'Segment Network'),
  sp(WAN, 'Network Attachment', 'shape/aws-cloud-wan-network-attachment'),

  o(VPC, 'VPC', 'aws/service/amazon-virtual-private-cloud'),
  o(VPC, 'VPC Peering', 'aws/resource/amazon-vpc.peering-connection'),
  o(VPC, 'Public Subnet', 'aws/group/public-subnet'),
  o(VPC, 'Private Subnet', 'aws/group/private-subnet'),
  sp(VPC, 'Isolated Subnet', 'shape/amazon-vpc-isolated-subnet'),
  o(VPC, 'Internet Gateway', 'aws/resource/amazon-vpc.internet-gateway'),
  sp(VPC, 'Egress-Only Internet Gateway', 'shape/amazon-vpc-egress-only-internet-gateway'),
  o(VPC, 'NAT Gateway', 'aws/resource/amazon-vpc.nat-gateway'),
  sh(VPC, 'Private NAT Gateway', 'aws/resource/amazon-vpc.nat-gateway'),
  sp(VPC, 'Route Table', 'shape/amazon-vpc-route-table'),
  o(VPC, 'Network ACL', 'aws/resource/amazon-vpc.network-access-control-list'),
  sp(VPC, 'Security Group', 'shape/amazon-vpc-security-group'),
  o(VPC, 'Elastic Network Interface', 'aws/resource/amazon-vpc.elastic-network-interface'),
  o(VPC, 'Elastic IP', 'aws/resource/amazon-ec2.elastic-ip-address'),
  o(VPC, 'Traffic Mirroring', 'aws/resource/amazon-vpc.traffic-mirroring'),
  o(VPC, 'VPC Flow Logs', 'aws/resource/amazon-vpc.flow-logs'),
  sp(VPC, 'VPC IP Address Manager', 'shape/amazon-vpc-vpc-ip-address-manager'),
  o(VPC, 'Reachability Analyzer', 'aws/resource/amazon-vpc.reachability-analyzer'),
  o(VPC, 'Network Access Analyzer', 'aws/resource/amazon-vpc.network-access-analyzer'),

  o(R53, 'Route 53', 'aws/service/amazon-route-53'),
  sh(R53, 'Public Hosted Zone', HZ),
  sh(R53, 'Private Hosted Zone', HZ),
  o(R53, 'Route 53 Resolver', RESOLVER),
  sh(R53, 'Inbound Resolver Endpoint', RESOLVER),
  sh(R53, 'Outbound Resolver Endpoint', RESOLVER),
  sp(R53, 'Resolver Rule', 'shape/amazon-route-53-resolver-rule'),
  o(R53, 'DNS Firewall', 'aws/resource/amazon-route-53.resolver-dns-firewall'),

  o(NS, 'AWS Network Firewall', 'aws/service/aws-network-firewall'),
  o(NS, 'Firewall Endpoint', 'aws/resource/aws-network-firewall.endpoints'),
  sp(NS, 'Firewall Policy', 'shape/aws-network-firewall-firewall-policy'),
  o(NS, 'AWS WAF', 'aws/service/aws-waf'),
  o(NS, 'AWS Shield', 'aws/service/aws-shield'),
  o(NS, 'AWS Firewall Manager', 'aws/service/aws-firewall-manager'),
  o(NS, 'AWS Verified Access', 'aws/service/aws-verified-access'),
  o(NS, 'Amazon GuardDuty', 'aws/service/amazon-guardduty'),
  o(NS, 'Amazon Inspector', 'aws/service/amazon-inspector'),
  o(NS, 'AWS Security Hub', 'aws/service/aws-security-hub'),
  o(NS, 'Amazon Detective', 'aws/service/amazon-detective'),
  o(NS, 'Amazon Macie', 'aws/service/amazon-macie'),

  o(LB, 'Application Load Balancer', 'aws/resource/elastic-load-balancing.application-load-balancer'),
  o(LB, 'Network Load Balancer', 'aws/resource/elastic-load-balancing.network-load-balancer'),
  o(LB, 'Gateway Load Balancer', 'aws/resource/elastic-load-balancing.gateway-load-balancer'),
  o(LB, 'Classic Load Balancer', 'aws/resource/elastic-load-balancing.classic-load-balancer'),
  sp(LB, 'Target Group', 'shape/elastic-load-balancing-target-group', 'ELB Target Group'),
  o(LB, 'AWS Direct Connect', 'aws/service/aws-direct-connect'),
  o(LB, 'Direct Connect Gateway', 'aws/resource/aws-direct-connect.gateway'),
  o(LB, 'Virtual Private Gateway', 'aws/resource/amazon-vpc.vpn-gateway'),
  o(LB, 'Customer Gateway', 'aws/resource/amazon-vpc.customer-gateway'),
  o(LB, 'Site-to-Site VPN', 'aws/service/aws-site-to-site-vpn'),
  o(LB, 'Client VPN', 'aws/service/aws-client-vpn'),
  o(LB, 'AWS Global Accelerator', 'aws/service/aws-global-accelerator'),
  o(LB, 'Amazon CloudFront', 'aws/service/amazon-cloudfront'),
];

/** Example searches from the specification and an item each must return in its top results. */
export const REQUIRED_SEARCHES: Array<{ query: string; expect: string }> = [
  { query: 'Lattice', expect: 'aws/service/amazon-vpc-lattice' },
  { query: 'VPC Lattice', expect: 'aws/service/amazon-vpc-lattice' },
  { query: 'VPCE', expect: 'aws/resource/amazon-vpc.endpoints' },
  { query: 'PrivateLink', expect: 'aws/service/aws-privatelink' },
  { query: 'TGW', expect: 'aws/service/aws-transit-gateway' },
  { query: 'Transit Gateway', expect: 'aws/service/aws-transit-gateway' },
  { query: 'Resource Gateway', expect: 'shape/amazon-vpc-lattice-resource-gateway' },
  { query: 'NLB', expect: 'aws/resource/elastic-load-balancing.network-load-balancer' },
  { query: 'ALB', expect: 'aws/resource/elastic-load-balancing.application-load-balancer' },
  { query: 'GWLB', expect: 'aws/resource/elastic-load-balancing.gateway-load-balancer' },
  { query: 'ENI', expect: 'aws/resource/amazon-vpc.elastic-network-interface' },
  { query: 'Route 53', expect: 'aws/service/amazon-route-53' },
  { query: 'R53', expect: 'aws/service/amazon-route-53' },
  { query: 'Network Firewall', expect: 'aws/service/aws-network-firewall' },
  { query: 'Security Group', expect: 'shape/amazon-vpc-security-group' },
  { query: 'SG', expect: 'shape/amazon-vpc-security-group' },
  { query: 'NACL', expect: 'aws/resource/amazon-vpc.network-access-control-list' },
  { query: 'IPAM', expect: 'shape/amazon-vpc-vpc-ip-address-manager' },
  { query: 'Cloud WAN', expect: 'aws/service/aws-cloud-wan' },
];
