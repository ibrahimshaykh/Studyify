import dns from "node:dns";
import mongoose from "mongoose";

declare global {
  // eslint-disable-next-line no-var
  var _mongooseConn: Promise<typeof mongoose> | undefined;
}

let dnsConfigured = false;

// Dev-only escape hatch: some routers refuse the SRV lookups mongodb+srv://
// needs, so MONGODB_DNS_SERVERS="1.1.1.1,8.8.8.8" overrides the resolver.
function applyDnsOverride() {
  if (dnsConfigured) return;
  const servers = (process.env.MONGODB_DNS_SERVERS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (servers.length) dns.setServers(servers);
  dnsConfigured = true;
}

export function connectDB(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    return Promise.reject(
      new Error("MONGODB_URI is not set — add it to .env.local")
    );
  }

  if (!global._mongooseConn) {
    try {
      applyDnsOverride();
    } catch {
      return Promise.reject(
        new Error(
          "MONGODB_DNS_SERVERS contains an invalid IP address - use a comma-separated list such as 1.1.1.1,8.8.8.8"
        )
      );
    }
    global._mongooseConn = mongoose.connect(uri).catch((err) => {
      global._mongooseConn = undefined;
      throw err;
    });
  }
  return global._mongooseConn;
}
