# AWS Icon Completeness Audit

Generated 2026-12-14T08:50:16.270Z by `npm run audit:icons`. Machine-readable results: [aws-icon-audit.json](aws-icon-audit.json).

**Result: PASS — coverage 100% of unique applicable icons** (unique applicable icons (size, format, resolution and theme variants of one icon count once)).

## Official package

| | |
|---|---|
| Package version | 07312026 |
| File | Icon-package_07312026.zip |
| Download source | https://d1.awsstatic.com/onedam/marketing-channels/website/public/shared/architecture-icon-release/Icon-package_07312026.5846e92413caa21490223536cc97f1269e44fa92.zip |
| Source page | https://aws.amazon.com/architecture/icons/ |
| Download date | 2026-12-14T03:16:27.195Z |
| SHA-256 | `d2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526` |
| Size | 13988918 bytes |

## Totals

| Measure | Count |
|---|---|
| Package entries (files + folders) | 8426 |
| Discovered source image assets (SVG + PNG) | 4035 (1852 SVG, 2183 PNG) |
| **Unique icons** | **809** |
| Service icons | 303 |
| Resource icons | 419 |
| General icons | 48 |
| Category icons | 26 |
| Architecture group icons | 13 |
| Dark-theme variants bundled | 50 |
| **Bundled icons** | **809** (859 asset files) |
| **Searchable icons** | **809** |
| Categories | 28 |
| Additional catalogue items | 31 resource shapes, 34 boundary presets, 36 generic enterprise symbols |

## Duplicate variants (not counted as separate icons)

| Variant type | Files |
|---|---|
| Size variants (16/32/48/64 of the same icon) | 993 |
| Format variants (PNG renderings of bundled SVGs) | 1852 |
| Resolution variants (@5x PNG exports) | 331 |
| Theme variants (dark, bundled alongside light) | 50 |
| Cross-category duplicates (identical artwork listed in two categories) | 0 |

Same file name with **different** artwork in two category folders is kept as separate icons: `aws/service/amazon-kinesis-video-streams~analytics`, `aws/service/amazon-kinesis-video-streams~media-services`, `aws/service/aws-compute-optimizer~compute`, `aws/service/aws-compute-optimizer~management-tools`.

## Missing, broken, excluded, failed

| | |
|---|---|
| Missing icons | 0 |
| Broken icon references | 0 |
| Icons that failed rendering | 0 |
| Catalogue entries that failed drag-and-drop | 0 |

Excluded package entries (not icon assets):

| Reason | Files |
|---|---|
| macOS resource-fork metadata (__MACOSX), not an image | 4119 |
| macOS Finder metadata (.DS_Store), not an image | 123 |

Package notes: 

- Whitespace in official file name normalised: "Resource-Icons_07312026/Res_Front-End-Web-Mobile/Res_Amazon-Location-Service_Map _48.png"
- Whitespace in official file name normalised: "Resource-Icons_07312026/Res_Front-End-Web-Mobile/Res_Amazon-Location-Service_Map _48.svg"
- Whitespace in official file name normalised: "Resource-Icons_07312026/Res_Front-End-Web-Mobile/Res_Amazon-Location-Service_Track _48.svg"
- Whitespace in official file name normalised: "Resource-Icons_07312026/Res_Front-End-Web-Mobile/Res_Amazon-Location-Service_Track _48.png"
- "AWS-Compute-Optimizer" has different artwork in 2 category folders; kept as separate icons
- "Amazon-Kinesis-Video-Streams" has different artwork in 2 category folders; kept as separate icons

## Acceptance checks

| Result | Check | Detail |
|---|---|---|
| ✅ PASS | Vendored package matches the recorded download checksum | sha256 d2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526 |
| ✅ PASS | Manifest was generated from this exact package | manifest d2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526 |
| ✅ PASS | Every entry of the official package has exactly one recorded disposition | 8426 package entries, 8426 inventory records, 0 unaccounted, 0 stale |
| ✅ PASS | Every extracted icon file matches the package byte-for-byte | 4035 image files hashed, 0 mismatches |
| ✅ PASS | Every excluded file has a reason and none are unrecognised file types | 4242 excluded |
| ✅ PASS | Every source image maps to an icon in the manifest | 4035 image files -> 809 unique icons; 0 orphan files |
| ✅ PASS | Every manifest icon has exactly one primary source asset | 0 without source, 0 without exactly one primary |
| ✅ PASS | Unique icon count agrees with an independent file-name derivation | independent: 807 names + 2 distinct-artwork splits = 809; manifest: 809 |
| ✅ PASS | Every unique icon is in the application bundle | 809 bundled of 809 |
| ✅ PASS | Zero broken icon references (manifest -> asset file -> bundle payload) | 859 assets, 0 broken |
| ✅ PASS | Bundled assets match the manifest hashes | 0 mismatches |
| ✅ PASS | Bundled assets are byte-identical to the official source files (original colours and proportions) | 0 modified |
| ✅ PASS | Standalone offline HTML embeds the complete icon library | 3.5 MiB |
| ✅ PASS | 100% of bundled unique icons are listed in the catalogue (All AWS Icons) | 809 listed; 0 missing |
| ✅ PASS | Every icon is found by searching its name | 809/809 found |
| ✅ PASS | Every icon category is searchable | 28 categories; unsearchable: none |
| ✅ PASS | All example searches from the specification return the expected item | 19/19; failures: none |
| ✅ PASS | All mandatory networking/security components are available | 90/90; failures: none |
| ✅ PASS | All required architecture group boundaries are available | 34 boundary presets; missing: none |
| ✅ PASS | Amazon VPC Lattice is available as an official icon | aws/service/amazon-vpc-lattice |
| ✅ PASS | Every catalogue entry can be dragged onto the canvas | 910/910 dragged (910 catalogue items) |
| ✅ PASS | Zero failed icon rendering tests | 899 canvas images decoded and painted; 0 failed |
| ✅ PASS | Every official icon rendered on the canvas | 809/809 |
| ✅ PASS | Exported SVG is self-contained, valid and renders | 3.9 MiB, 899 embedded images, 0 external refs |
| ✅ PASS | Exported diagram reloads with every icon embedded (no library needed) | 926 embedded icon snapshots; 0 unresolved after reload |
| ✅ PASS | Exported HTML has no external references | 0 external refs |
| ✅ PASS | No network requests while running (offline mode) | 0 requests |
| ✅ PASS | No console errors | none |

## Categories

| Requested category | In the official package | Icons | Note |
|---|---|---|---|
| Analytics | Analytics | 52 |  |
| Application Integration | Application Integration | 26 |  |
| Artificial Intelligence | Artificial Intelligence | 52 |  |
| Machine Learning | Artificial Intelligence | 52 | merged into "Artificial Intelligence" in the official package |
| Blockchain | Blockchain | 3 |  |
| Business Applications | Business Applications | 17 |  |
| Cloud Financial Management | Cloud Financial Management | 8 |  |
| Compute | Compute | 38 |  |
| Containers | Containers | 19 |  |
| Customer Enablement | Customer Enablement | 9 |  |
| Database | Database | 51 |  |
| Developer Tools | Developer Tools | 18 |  |
| End User Computing | End User Computing | 2 |  |
| Front-End Web and Mobile | Front-End Web and Mobile | 10 |  |
| Games | Games | 4 |  |
| Internet of Things | Internet of Things | 86 |  |
| Management and Governance | Management and Governance | 75 |  |
| Media Services | Media Services | 23 |  |
| Migration and Modernization | Migration and Modernization | 23 |  |
| Networking and Content Delivery | Networking and Content Delivery | 66 |  |
| Quantum Technologies | Quantum Technologies | 15 |  |
| Robotics | — | 0 | not present in the official package release |
| Satellite | Satellite | 2 |  |
| Security, Identity and Compliance | Security, Identity and Compliance | 57 |  |
| Storage | Storage | 89 |  |
| General Resources | General Resources | 48 |  |
| Architecture Groups | Architecture Groups | 13 |  |

Additional categories discovered in the package: Customer Experience, Multicloud and Hybrid, Serverless.

## Mandatory components

| Family | Component | Representation | Catalogue item |
|---|---|---|---|
| Amazon VPC Lattice | VPC Lattice | Official AWS icon | Amazon VPC Lattice (`aws/service/amazon-vpc-lattice`) |
| Amazon VPC Lattice | Service Network | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Service Network (`shape/amazon-vpc-lattice-service-network`) |
| Amazon VPC Lattice | Service | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Service (`shape/amazon-vpc-lattice-service`) |
| Amazon VPC Lattice | Service Network Association | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Service Network Association (`shape/amazon-vpc-lattice-service-network-association`) |
| Amazon VPC Lattice | Service Network VPC Association | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Service Network VPC Association (`shape/amazon-vpc-lattice-service-network-vpc-association`) |
| Amazon VPC Lattice | Service Network VPC Endpoint | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Service Network VPC Endpoint (`shape/amazon-vpc-lattice-service-network-vpc-endpoint`) |
| Amazon VPC Lattice | Resource Gateway | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Resource Gateway (`shape/amazon-vpc-lattice-resource-gateway`) |
| Amazon VPC Lattice | Resource Configuration | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Resource Configuration (`shape/amazon-vpc-lattice-resource-configuration`) |
| Amazon VPC Lattice | Resource Endpoint | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Resource Endpoint (`shape/amazon-vpc-lattice-resource-endpoint`) |
| Amazon VPC Lattice | Target Group | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Target Group (`shape/amazon-vpc-lattice-target-group`) |
| Amazon VPC Lattice | Listener | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Listener (`shape/amazon-vpc-lattice-listener`) |
| Amazon VPC Lattice | Listener Rule | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Listener Rule (`shape/amazon-vpc-lattice-listener-rule`) |
| Amazon VPC Lattice | Authentication Policy | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Authentication Policy (`shape/amazon-vpc-lattice-authentication-policy`) |
| Amazon VPC Lattice | Service Network Resource Association | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Service Network Resource Association (`shape/amazon-vpc-lattice-service-network-resource-association`) |
| Amazon VPC Lattice | Resource Configuration Group | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Resource Configuration Group (`shape/amazon-vpc-lattice-resource-configuration-group`) |
| Amazon VPC Lattice | Resource Configuration Child | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Resource Configuration Child (`shape/amazon-vpc-lattice-resource-configuration-child`) |
| Amazon VPC Lattice | Access Log Subscription | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Access Log Subscription (`shape/amazon-vpc-lattice-access-log-subscription`) |
| Amazon VPC Lattice | Target Group Health Check | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Target Group Health Check (`shape/amazon-vpc-lattice-target-group-health-check`) |
| AWS PrivateLink | Interface VPC Endpoint | Official icon of its resource family | Amazon VPC Endpoints (`aws/resource/amazon-vpc.endpoints`) |
| AWS PrivateLink | Gateway VPC Endpoint | Official icon of its resource family | Amazon VPC Endpoints (`aws/resource/amazon-vpc.endpoints`) |
| AWS PrivateLink | Gateway Load Balancer Endpoint | Official icon of its resource family | Amazon VPC Endpoints (`aws/resource/amazon-vpc.endpoints`) |
| AWS PrivateLink | Resource VPC Endpoint | Official icon of its resource family | Amazon VPC Endpoints (`aws/resource/amazon-vpc.endpoints`) |
| AWS PrivateLink | Service Network VPC Endpoint | Labelled resource shape (not AWS artwork) | Amazon VPC Lattice Service Network VPC Endpoint (`shape/amazon-vpc-lattice-service-network-vpc-endpoint`) |
| AWS PrivateLink | Endpoint Service | Official icon of its resource family | AWS PrivateLink (`aws/service/aws-privatelink`) |
| AWS PrivateLink | Service Provider | Labelled resource shape (not AWS artwork) | AWS PrivateLink Service Provider (`shape/aws-privatelink-service-provider`) |
| AWS PrivateLink | Service Consumer | Labelled resource shape (not AWS artwork) | AWS PrivateLink Service Consumer (`shape/aws-privatelink-service-consumer`) |
| AWS Transit Gateway | Transit Gateway | Official AWS icon | AWS Transit Gateway (`aws/service/aws-transit-gateway`) |
| AWS Transit Gateway | VPC Attachment | Official icon of its resource family | AWS Transit Gateway Attachment (`aws/resource/aws-transit-gateway.attachment`) |
| AWS Transit Gateway | VPN Attachment | Official icon of its resource family | AWS Transit Gateway Attachment (`aws/resource/aws-transit-gateway.attachment`) |
| AWS Transit Gateway | Direct Connect Gateway Attachment | Official icon of its resource family | AWS Transit Gateway Attachment (`aws/resource/aws-transit-gateway.attachment`) |
| AWS Transit Gateway | Peering Attachment | Official icon of its resource family | AWS Transit Gateway Attachment (`aws/resource/aws-transit-gateway.attachment`) |
| AWS Transit Gateway | Transit Gateway Route Table | Labelled resource shape (not AWS artwork) | AWS Transit Gateway Transit Gateway Route Table (`shape/aws-transit-gateway-transit-gateway-route-table`) |
| AWS Transit Gateway | Transit Gateway Connect | Labelled resource shape (not AWS artwork) | AWS Transit Gateway Transit Gateway Connect (`shape/aws-transit-gateway-transit-gateway-connect`) |
| AWS Cloud WAN | Cloud WAN | Official AWS icon | AWS Cloud WAN (`aws/service/aws-cloud-wan`) |
| AWS Cloud WAN | Core Network | Labelled resource shape (not AWS artwork) | AWS Cloud WAN Core Network (`shape/aws-cloud-wan-core-network`) |
| AWS Cloud WAN | Core Network Edge | Official AWS icon | AWS Cloud WAN Core Network Edge (`aws/resource/aws-cloud-wan.core-network-edge`) |
| AWS Cloud WAN | Network Segment | Official AWS icon | AWS Cloud WAN Segment Network (`aws/resource/aws-cloud-wan.segment-network`) |
| AWS Cloud WAN | Network Attachment | Labelled resource shape (not AWS artwork) | AWS Cloud WAN Network Attachment (`shape/aws-cloud-wan-network-attachment`) |
| Amazon VPC | VPC | Official AWS icon | Amazon Virtual Private Cloud (`aws/service/amazon-virtual-private-cloud`) |
| Amazon VPC | VPC Peering | Official AWS icon | Amazon VPC Peering Connection (`aws/resource/amazon-vpc.peering-connection`) |
| Amazon VPC | Public Subnet | Official AWS icon | Public subnet (`aws/group/public-subnet`) |
| Amazon VPC | Private Subnet | Official AWS icon | Private subnet (`aws/group/private-subnet`) |
| Amazon VPC | Isolated Subnet | Labelled resource shape (not AWS artwork) | Amazon VPC Isolated Subnet (`shape/amazon-vpc-isolated-subnet`) |
| Amazon VPC | Internet Gateway | Official AWS icon | Amazon VPC Internet Gateway (`aws/resource/amazon-vpc.internet-gateway`) |
| Amazon VPC | Egress-Only Internet Gateway | Labelled resource shape (not AWS artwork) | Amazon VPC Egress-Only Internet Gateway (`shape/amazon-vpc-egress-only-internet-gateway`) |
| Amazon VPC | NAT Gateway | Official AWS icon | Amazon VPC NAT Gateway (`aws/resource/amazon-vpc.nat-gateway`) |
| Amazon VPC | Private NAT Gateway | Official icon of its resource family | Amazon VPC NAT Gateway (`aws/resource/amazon-vpc.nat-gateway`) |
| Amazon VPC | Route Table | Labelled resource shape (not AWS artwork) | Amazon VPC Route Table (`shape/amazon-vpc-route-table`) |
| Amazon VPC | Network ACL | Official AWS icon | Amazon VPC Network Access Control List (`aws/resource/amazon-vpc.network-access-control-list`) |
| Amazon VPC | Security Group | Labelled resource shape (not AWS artwork) | Amazon VPC Security Group (`shape/amazon-vpc-security-group`) |
| Amazon VPC | Elastic Network Interface | Official AWS icon | Amazon VPC Elastic Network Interface (`aws/resource/amazon-vpc.elastic-network-interface`) |
| Amazon VPC | Elastic IP | Official AWS icon | Amazon EC2 Elastic IP Address (`aws/resource/amazon-ec2.elastic-ip-address`) |
| Amazon VPC | Traffic Mirroring | Official AWS icon | Amazon VPC Traffic Mirroring (`aws/resource/amazon-vpc.traffic-mirroring`) |
| Amazon VPC | VPC Flow Logs | Official AWS icon | Amazon VPC Flow Logs (`aws/resource/amazon-vpc.flow-logs`) |
| Amazon VPC | VPC IP Address Manager | Labelled resource shape (not AWS artwork) | Amazon VPC VPC IP Address Manager (`shape/amazon-vpc-vpc-ip-address-manager`) |
| Amazon VPC | Reachability Analyzer | Official AWS icon | Amazon VPC Reachability Analyzer (`aws/resource/amazon-vpc.reachability-analyzer`) |
| Amazon VPC | Network Access Analyzer | Official AWS icon | Amazon VPC Network Access Analyzer (`aws/resource/amazon-vpc.network-access-analyzer`) |
| Amazon Route 53 | Route 53 | Official AWS icon | Amazon Route 53 (`aws/service/amazon-route-53`) |
| Amazon Route 53 | Public Hosted Zone | Official icon of its resource family | Amazon Route 53 Hosted Zone (`aws/resource/amazon-route-53-hosted-zone`) |
| Amazon Route 53 | Private Hosted Zone | Official icon of its resource family | Amazon Route 53 Hosted Zone (`aws/resource/amazon-route-53-hosted-zone`) |
| Amazon Route 53 | Route 53 Resolver | Official AWS icon | Amazon Route 53 Resolver (`aws/resource/amazon-route-53.resolver`) |
| Amazon Route 53 | Inbound Resolver Endpoint | Official icon of its resource family | Amazon Route 53 Resolver (`aws/resource/amazon-route-53.resolver`) |
| Amazon Route 53 | Outbound Resolver Endpoint | Official icon of its resource family | Amazon Route 53 Resolver (`aws/resource/amazon-route-53.resolver`) |
| Amazon Route 53 | Resolver Rule | Labelled resource shape (not AWS artwork) | Amazon Route 53 Resolver Rule (`shape/amazon-route-53-resolver-rule`) |
| Amazon Route 53 | DNS Firewall | Official AWS icon | Amazon Route 53 Resolver DNS Firewall (`aws/resource/amazon-route-53.resolver-dns-firewall`) |
| AWS Network Security | AWS Network Firewall | Official AWS icon | AWS Network Firewall (`aws/service/aws-network-firewall`) |
| AWS Network Security | Firewall Endpoint | Official AWS icon | AWS Network Firewall Endpoints (`aws/resource/aws-network-firewall.endpoints`) |
| AWS Network Security | Firewall Policy | Labelled resource shape (not AWS artwork) | AWS Network Firewall Firewall Policy (`shape/aws-network-firewall-firewall-policy`) |
| AWS Network Security | AWS WAF | Official AWS icon | AWS WAF (`aws/service/aws-waf`) |
| AWS Network Security | AWS Shield | Official AWS icon | AWS Shield (`aws/service/aws-shield`) |
| AWS Network Security | AWS Firewall Manager | Official AWS icon | AWS Firewall Manager (`aws/service/aws-firewall-manager`) |
| AWS Network Security | AWS Verified Access | Official AWS icon | AWS Verified Access (`aws/service/aws-verified-access`) |
| AWS Network Security | Amazon GuardDuty | Official AWS icon | Amazon GuardDuty (`aws/service/amazon-guardduty`) |
| AWS Network Security | Amazon Inspector | Official AWS icon | Amazon Inspector (`aws/service/amazon-inspector`) |
| AWS Network Security | AWS Security Hub | Official AWS icon | AWS Security Hub (`aws/service/aws-security-hub`) |
| AWS Network Security | Amazon Detective | Official AWS icon | Amazon Detective (`aws/service/amazon-detective`) |
| AWS Network Security | Amazon Macie | Official AWS icon | Amazon Macie (`aws/service/amazon-macie`) |
| Load Balancing and Hybrid Connectivity | Application Load Balancer | Official AWS icon | Elastic Load Balancing Application Load Balancer (`aws/resource/elastic-load-balancing.application-load-balancer`) |
| Load Balancing and Hybrid Connectivity | Network Load Balancer | Official AWS icon | Elastic Load Balancing Network Load Balancer (`aws/resource/elastic-load-balancing.network-load-balancer`) |
| Load Balancing and Hybrid Connectivity | Gateway Load Balancer | Official AWS icon | Elastic Load Balancing Gateway Load Balancer (`aws/resource/elastic-load-balancing.gateway-load-balancer`) |
| Load Balancing and Hybrid Connectivity | Classic Load Balancer | Official AWS icon | Elastic Load Balancing Classic Load Balancer (`aws/resource/elastic-load-balancing.classic-load-balancer`) |
| Load Balancing and Hybrid Connectivity | Target Group | Labelled resource shape (not AWS artwork) | Elastic Load Balancing Target Group (`shape/elastic-load-balancing-target-group`) |
| Load Balancing and Hybrid Connectivity | AWS Direct Connect | Official AWS icon | AWS Direct Connect (`aws/service/aws-direct-connect`) |
| Load Balancing and Hybrid Connectivity | Direct Connect Gateway | Official AWS icon | AWS Direct Connect Gateway (`aws/resource/aws-direct-connect.gateway`) |
| Load Balancing and Hybrid Connectivity | Virtual Private Gateway | Official AWS icon | Amazon VPC VPN Gateway (`aws/resource/amazon-vpc.vpn-gateway`) |
| Load Balancing and Hybrid Connectivity | Customer Gateway | Official AWS icon | Amazon VPC Customer Gateway (`aws/resource/amazon-vpc.customer-gateway`) |
| Load Balancing and Hybrid Connectivity | Site-to-Site VPN | Official AWS icon | AWS Site to Site VPN (`aws/service/aws-site-to-site-vpn`) |
| Load Balancing and Hybrid Connectivity | Client VPN | Official AWS icon | AWS Client VPN (`aws/service/aws-client-vpn`) |
| Load Balancing and Hybrid Connectivity | AWS Global Accelerator | Official AWS icon | AWS Global Accelerator (`aws/service/aws-global-accelerator`) |
| Load Balancing and Hybrid Connectivity | Amazon CloudFront | Official AWS icon | Amazon CloudFront (`aws/service/amazon-cloudfront`) |

## Browser run (stage 5)

Standalone build opened from disk with networking disabled; 910 catalogue entries dragged through the real drag-and-drop handlers, 899 canvas images decoded and painted, whole diagram exported as SVG (3.9 MiB, 899 embedded images), JSON (926 embedded icons) and HTML. Network requests: 0. Duration: 10.2 s.
