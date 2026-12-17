import si from 'systeminformation';

let cache = null;
let lastFetch = 0;
const CACHE_TTL = 3000; // 3 seconds

export async function getVitals() {
  const now = Date.now();
  if (cache && now - lastFetch < CACHE_TTL) return cache;

  const [cpu, mem, fsSize, networkStats, osInfo, time, gfx] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
    si.networkStats(),
    si.osInfo(),
    si.time(),
    si.graphics().catch(() => ({ controllers: [] })),
  ]);

  const rootDisk = fsSize.find(d => d.mount === '/') || fsSize[0] || {};
  const net = networkStats[0] || {};
  const gpu0 = gfx.controllers?.[0];

  cache = {
    cpu: {
      load: Math.round(cpu.currentLoad * 10) / 10,
      cores: cpu.cpus?.length || 0,
    },
    memory: {
      used: mem.used,
      total: mem.total,
      percent: Math.round((mem.used / mem.total) * 1000) / 10,
    },
    disk: {
      used: rootDisk.used || 0,
      total: rootDisk.size || 0,
      percent: Math.round((rootDisk.use || 0) * 10) / 10,
    },
    network: {
      rxSec: net.rx_sec || 0,
      txSec: net.tx_sec || 0,
    },
    gpu: gpu0 ? {
      name: gpu0.model || 'GPU',
      vramTotal: gpu0.memoryTotal || 0,
      vramUsed: gpu0.memoryUsed || 0,
      util: gpu0.utilizationGpu ?? null,
      temp: gpu0.temperatureGpu ?? null,
    } : null,
    uptime: time.uptime,
    os: `${osInfo.distro} ${osInfo.release}`,
    timestamp: now,
  };

  lastFetch = now;
  return cache;
}
