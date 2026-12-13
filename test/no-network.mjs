// Preloaded into the server under test: any attempt to open a network
// connection or resolve a name aborts the process with exit code 99.
import net from "node:net";
import dns from "node:dns";
const die = (what) => () => {
  process.stderr.write(`NETWORK ATTEMPT: ${what}\n`);
  process.exit(99);
};
globalThis.fetch = die("fetch");
net.Socket.prototype.connect = die("net.Socket.connect");
net.connect = net.createConnection = die("net.connect");
dns.lookup = die("dns.lookup");
dns.resolve = die("dns.resolve");
