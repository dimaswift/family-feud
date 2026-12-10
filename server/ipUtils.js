const os = require('os');

// Adapters that are never the Wi-Fi/LAN the phones are on: VM/WSL/Docker switches, VPNs, tunnels.
// Their addresses must not end up in the QR code of the remote.
const VIRTUAL_ADAPTER = /(virtual|vmware|vbox|hyper-?v|vethernet|wsl|docker|default switch|loopback|bluetooth|tap-|tun|vpn|radmin|hamachi|zerotier|tailscale|wireguard|openvpn|npcap|teredo|isatap)/i;

function rangeScore(ip) {
    if (ip.startsWith('192.168.')) return 3;
    if (ip.startsWith('10.')) return 2;
    const m = ip.match(/^172\.(\d+)\./);
    if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return 1;
    return 0;
}

/**
 * All local IPv4 addresses, best first: real adapters before virtual ones,
 * then private ranges (192.168 > 10 > 172.16-31) before anything else.
 * @returns {{ address: string, name: string, virtual: boolean }[]}
 */
function getLocalIps() {
    const interfaces = os.networkInterfaces();
    const results = [];
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] || []) {
            if (iface.internal || iface.family !== 'IPv4') continue;
            if (iface.address.startsWith('169.254.')) continue; // no DHCP lease, unreachable
            results.push({ address: iface.address, name, virtual: VIRTUAL_ADAPTER.test(name) });
        }
    }
    results.sort((a, b) => (a.virtual - b.virtual) || (rangeScore(b.address) - rangeScore(a.address)));
    return results;
}

module.exports = { getLocalIps };
