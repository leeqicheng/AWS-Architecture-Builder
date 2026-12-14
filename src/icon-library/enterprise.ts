/**
 * Generic enterprise infrastructure symbols (non-AWS, original line art) for
 * on-premises and hybrid diagrams. They are labelled "Generic" in the UI and
 * never presented as AWS icons. The Enterprise tab also lists the official AWS
 * General Resources icons (users, clients, servers, office buildings, ...).
 */

export interface EnterpriseIconDef {
  id: string;
  name: string;
  aliases: string[];
  svg: string;
}

const C = '#3B4A5C';
const wrap = (body: string, title: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><title>${title} (generic, not an AWS icon)</title>` +
  `<g fill="none" stroke="${C}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;

type IconArtwork = [slug: string, name: string, aliases: string[], body: string];

const defs: IconArtwork[] = [
  ['server', 'Server', ['Physical Server', 'Host', 'Bare Metal'], '<rect x="14" y="8" width="36" height="48" rx="3"/><line x1="14" y1="24" x2="50" y2="24"/><line x1="14" y1="40" x2="50" y2="40"/><circle cx="42" cy="16" r="1.8"/><circle cx="42" cy="32" r="1.8"/><circle cx="42" cy="48" r="1.8"/>'],
  ['rack', 'Server Rack', ['Rack', 'Cabinet'], '<rect x="12" y="6" width="40" height="52" rx="2"/><rect x="17" y="12" width="30" height="8"/><rect x="17" y="24" width="30" height="8"/><rect x="17" y="36" width="30" height="8"/><line x1="18" y1="52" x2="46" y2="52"/>'],
  ['database', 'Database Server', ['RDBMS', 'SQL Server', 'Oracle', 'On-prem Database'], '<ellipse cx="32" cy="14" rx="18" ry="6"/><path d="M14 14v36c0 3.3 8 6 18 6s18-2.7 18-6V14"/><path d="M14 26c0 3.3 8 6 18 6s18-2.7 18-6"/><path d="M14 38c0 3.3 8 6 18 6s18-2.7 18-6"/>'],
  ['firewall', 'Firewall', ['Perimeter Firewall', 'NGFW', 'Palo Alto', 'Fortinet'], '<rect x="8" y="12" width="48" height="40" rx="2"/><line x1="8" y1="25" x2="56" y2="25"/><line x1="8" y1="38" x2="56" y2="38"/><line x1="24" y1="12" x2="24" y2="25"/><line x1="40" y1="12" x2="40" y2="25"/><line x1="16" y1="25" x2="16" y2="38"/><line x1="32" y1="25" x2="32" y2="38"/><line x1="48" y1="25" x2="48" y2="38"/><line x1="24" y1="38" x2="24" y2="52"/><line x1="40" y1="38" x2="40" y2="52"/>'],
  ['router', 'Router', ['Edge Router', 'CPE'], '<circle cx="32" cy="32" r="22"/><path d="M22 26h20l-5-5M42 38H22l5 5"/>'],
  ['switch', 'Network Switch', ['Switch', 'L2 Switch', 'L3 Switch'], '<rect x="6" y="20" width="52" height="24" rx="3"/><path d="M16 28h26l-4-4M48 36H22l4 4"/>'],
  ['load-balancer', 'Load Balancer (generic)', ['F5', 'ADC', 'Hardware Load Balancer'], '<circle cx="32" cy="14" r="6"/><circle cx="14" cy="50" r="6"/><circle cx="32" cy="50" r="6"/><circle cx="50" cy="50" r="6"/><path d="M32 20v24M29 19L16 44M35 19l13 25"/>'],
  ['vpn-concentrator', 'VPN Concentrator', ['VPN Appliance', 'IPsec Gateway'], '<rect x="8" y="22" width="48" height="22" rx="3"/><rect x="24" y="10" width="16" height="14" rx="7"/><circle cx="32" cy="33" r="3"/>'],
  ['wireless', 'Wireless Access Point', ['Wi-Fi', 'WLAN', 'AP'], '<circle cx="32" cy="46" r="3"/><path d="M22 36a14 14 0 0 1 20 0M14 28a25 25 0 0 1 36 0M6 20a36 36 0 0 1 52 0"/>'],
  ['workstation', 'Workstation', ['Desktop', 'PC'], '<rect x="8" y="10" width="48" height="32" rx="2"/><line x1="32" y1="42" x2="32" y2="52"/><line x1="20" y1="54" x2="44" y2="54"/>'],
  ['laptop', 'Laptop', ['Notebook', 'Endpoint'], '<rect x="12" y="14" width="40" height="28" rx="2"/><path d="M6 48h52l-4-6H10z"/>'],
  ['mobile', 'Mobile Device', ['Phone', 'Smartphone', 'Mobile Client'], '<rect x="20" y="6" width="24" height="52" rx="4"/><line x1="29" y1="51" x2="35" y2="51"/>'],
  ['user', 'User (generic)', ['Person', 'Employee', 'Operator'], '<circle cx="32" cy="20" r="10"/><path d="M12 56c0-11 9-18 20-18s20 7 20 18"/>'],
  ['mainframe', 'Mainframe', ['IBM Z', 'AS/400', 'Legacy System'], '<rect x="10" y="8" width="20" height="48" rx="2"/><rect x="34" y="8" width="20" height="48" rx="2"/><line x1="14" y1="16" x2="26" y2="16"/><line x1="38" y1="16" x2="50" y2="16"/><line x1="14" y1="22" x2="26" y2="22"/><line x1="38" y1="22" x2="50" y2="22"/>'],
  ['storage-array', 'Storage Array', ['SAN', 'NAS', 'Disk Array'], '<rect x="8" y="12" width="48" height="12" rx="2"/><rect x="8" y="26" width="48" height="12" rx="2"/><rect x="8" y="40" width="48" height="12" rx="2"/><circle cx="48" cy="18" r="1.8"/><circle cx="48" cy="32" r="1.8"/><circle cx="48" cy="46" r="1.8"/>'],
  ['internet', 'Internet (generic)', ['Public Internet', 'WWW', 'Web'], '<circle cx="32" cy="32" r="24"/><ellipse cx="32" cy="32" rx="10" ry="24"/><line x1="8" y1="32" x2="56" y2="32"/><path d="M12 20h40M12 44h40"/>'],
  ['cloud', 'Third-Party Cloud', ['External Cloud', 'Other Cloud', 'Azure', 'GCP', 'SaaS'], '<path d="M18 46h30a10 10 0 0 0 0-20 14 14 0 0 0-27-3 10 10 0 0 0-3 23z"/>'],
  ['branch', 'Branch Office', ['Remote Site', 'Office'], '<path d="M10 54V26l22-14 22 14v28z"/><rect x="26" y="38" width="12" height="16"/>'],
  ['datacenter', 'Data Centre (generic)', ['Data Center', 'Colocation', 'Colo'], '<path d="M6 54h52M10 54V18h44v36"/><rect x="16" y="24" width="10" height="24"/><rect x="38" y="24" width="10" height="24"/>'],
  ['directory', 'Directory Service', ['Active Directory', 'LDAP', 'Identity Provider', 'IdP'], '<circle cx="32" cy="14" r="7"/><circle cx="14" cy="48" r="7"/><circle cx="50" cy="48" r="7"/><path d="M28 20L18 42M36 20l10 22M21 48h22"/>'],
  ['api', 'API (generic)', ['REST API', 'Endpoint', 'Web Service'], '<path d="M22 18L8 32l14 14M42 18l14 14-14 14M36 14l-8 36"/>'],
  ['queue', 'Message Queue (generic)', ['MQ', 'Broker', 'RabbitMQ', 'IBM MQ'], '<rect x="6" y="22" width="52" height="20" rx="3"/><line x1="18" y1="22" x2="18" y2="42"/><line x1="30" y1="22" x2="30" y2="42"/><line x1="42" y1="22" x2="42" y2="42"/>'],
  ['container', 'Container (generic)', ['Docker', 'OCI Container'], '<path d="M32 6l22 12v28L32 58 10 46V18z"/><path d="M10 18l22 12 22-12M32 30v28"/>'],
  ['iot-device', 'IoT Device (generic)', ['Sensor', 'Edge Device', 'PLC'], '<rect x="18" y="18" width="28" height="28" rx="3"/><path d="M24 18v-8M32 18v-8M40 18v-8M24 46v8M32 46v8M40 46v8M18 24h-8M18 32h-8M18 40h-8M46 24h8M46 32h8M46 40h8"/>'],
  ['hsm', 'Hardware Security Module', ['HSM', 'Key Store'], '<rect x="8" y="20" width="48" height="28" rx="3"/><circle cx="26" cy="34" r="6"/><path d="M32 34h16M44 34v6"/>'],
  ['siem', 'SIEM / Monitoring', ['Monitoring', 'Splunk', 'Logging', 'SOC'], '<rect x="8" y="10" width="48" height="36" rx="2"/><path d="M14 36l10-10 8 6 12-14 6 6"/><line x1="24" y1="54" x2="40" y2="54"/>'],
];

const serverClientDefs: IconArtwork[] = [
  ['web-server', 'Web Server', ['HTTP Server', 'HTTPS Server', 'Public Web Host', 'Nginx', 'Apache HTTP Server', 'IIS'],
    '<rect x="8" y="10" width="48" height="30" rx="3"/><path d="M8 19h48M25 25l-5 5 5 5m14-10 5 5-5 5m-5-11-4 12"/><rect x="8" y="46" width="48" height="10" rx="2"/><path d="M15 51h11m21 0h2"/>'],
  ['application-server', 'Application Server', ['App Server', 'Backend Server', 'Middleware', 'Application Host'],
    '<rect x="9" y="8" width="46" height="17" rx="3"/><rect x="9" y="39" width="46" height="17" rx="3"/><path d="M17 17h12m-12 30h12m8-30h2m7 0h2m-11 30h2m7 0h2M23 25v14m18-14v14M23 32h18"/>'],
  ['file-server', 'File Server', ['File Share', 'SMB Server', 'NFS Server', 'Shared Storage'],
    '<path d="M8 17h19l5 6h23v14H8zM8 37l5-12h45l-5 12"/><rect x="8" y="43" width="47" height="12" rx="2"/><path d="M15 49h12m19 0h2"/>'],
  ['virtual-machine', 'Virtual Machine', ['VM', 'Virtual Server', 'Guest Server', 'Compute Instance'],
    '<rect x="8" y="10" width="48" height="34" rx="3"/><path d="M8 18h48m-24 26v10m-12 0h24"/><rect x="20" y="24" width="24" height="14" rx="2"/><path d="M25 31h8m5 0h1"/>'],
  ['dns-server', 'DNS Server', ['Name Server', 'DNS Resolver', 'Domain Name System'],
    '<circle cx="32" cy="23" r="15"/><ellipse cx="32" cy="23" rx="6" ry="15"/><path d="M17 23h30m-33 15h36"/><rect x="8" y="43" width="48" height="12" rx="2"/><path d="M15 49h12m20 0h2"/>'],
  ['public-clients', 'Public Clients', ['Internet Users', 'External Users', 'Public Users', 'Customers', 'Client Group'],
    '<circle cx="32" cy="21" r="8"/><path d="M16 53v-4a16 16 0 0 1 32 0v4ZM18 18a6 6 0 1 0 0 12m28-12a6 6 0 1 1 0 12M13 35a11 11 0 0 0-7 10v4m45-14a11 11 0 0 1 7 10v4"/>'],
  ['browser-client', 'Browser Client', ['Web Browser', 'HTTP Client', 'Web Client', 'Browser'],
    '<rect x="6" y="12" width="52" height="40" rx="3"/><path d="M6 22h52m-44-5h1m6 0h1m6 0h1m0 12-6 6 6 6m7-12 6 6-6 6"/>'],
  ['tablet', 'Tablet', ['Tablet Client', 'Touchscreen Device'],
    '<rect x="12" y="6" width="40" height="52" rx="4"/><path d="M17 13h30v35H17zm13 40h4"/>'],
  ['public-endpoint', 'Public Endpoint', ['Public IP', 'Public Interface', 'Internet Endpoint', 'External Endpoint', 'Network Interface', 'NIC', 'Ethernet Port'],
    '<path d="M19 12h26a4 4 0 0 1 4 4v22a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4Z"/><path d="M23 20h18v10h-4v5H27v-5h-4Zm1 4v3m5-3v3m6-3v3m5-3v3M32 42v9m-13 0h26"/><circle cx="32" cy="55" r="3"/>'],
  ['edge-gateway', 'Edge Gateway', ['Internet Edge', 'WAN Gateway', 'ISP Router', 'Modem', 'Internet Gateway (generic)'],
    '<rect x="8" y="20" width="48" height="26" rx="4"/><path d="M28 28H16l4-4m16 14h12l-4 4m-12-16v14M21 46v5m22-5v5"/><circle cx="47" cy="27" r="2"/>'],
];

const existingServerClients = ['server', 'rack', 'database', 'firewall', 'router', 'switch', 'load-balancer', 'workstation', 'laptop', 'mobile', 'user', 'internet'];
export const SERVER_CLIENT_IDS = new Set(
  [...existingServerClients, ...serverClientDefs.map(([slug]) => slug)].map((slug) => `enterprise/${slug}`),
);

export const ENTERPRISE_ICONS: EnterpriseIconDef[] = [...defs, ...serverClientDefs].map(([slug, name, aliases, body]) => ({
  id: `enterprise/${slug}`,
  name,
  aliases,
  svg: wrap(body, name),
}));

/** Official AWS General Resources icons also shown in the Enterprise tab. */
export const ENTERPRISE_GENERAL_HINTS = /client|user|server|office|internet|globe|mobile|firewall|database|disk|tape|data-center|corporate|saml|credentials|ssl|shield/i;
