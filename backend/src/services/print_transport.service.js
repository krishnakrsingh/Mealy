/**
 * Print transports.
 *
 * A transport adapter has this contract:
 *
 *   {
 *     name: string,
 *     label: string,
 *     available(): boolean | Promise<boolean>,
 *     send({ buffer, printer, jobId, timeoutMs }): Promise<PrintResult>,
 *     status?(printer): Promise<PrintResult>
 *   }
 *
 * PrintResult:
 *   {
 *     ok: boolean,
 *     status: "printed" | "queued_for_browser" | "transport_unavailable" | "timeout" | "error",
 *     transport: string,
 *     bytes: number,
 *     error?: string,
 *     detail?: object
 *   }
 *
 * HARDWARE HONESTY RULE
 * ----------------------
 * Only the TCP transport talks to a real device from this process. USB and
 * Bluetooth need a native host adapter (node-usb, a print daemon, a BLE stack)
 * that is NOT installed in this environment, so those adapters return an
 * explicit `transport_unavailable` result. They never report a silent success.
 */

const net = require("net");

const DEFAULT_PORT = 9100;
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * @typedef {object} PrintResult
 * @property {boolean} ok
 * @property {string} status
 * @property {string} transport
 * @property {number} bytes
 * @property {string} [error]
 * @property {object} [detail]
 */

/** Registry of transport adapters. */
const adapters = new Map();

/**
 * Register (or replace) a transport adapter.
 * @param {object} adapter
 */
function registerTransport(adapter) {
  if (!adapter || !adapter.name || typeof adapter.send !== "function") {
    throw new Error("Transport adapter requires a name and a send() function");
  }
  adapters.set(adapter.name, {
    label: adapter.name,
    available: () => true,
    ...adapter,
  });
  return adapter;
}

/**
 * @param {string} name
 * @returns {object|null}
 */
function getTransport(name) {
  return adapters.get(String(name || "").toLowerCase()) || null;
}

/**
 * Describe every registered transport and whether it can be used right now.
 * @returns {Promise<Array<{name: string, label: string, available: boolean, reason?: string}>>}
 */
async function describeTransports() {
  const out = [];
  for (const [name, adapter] of adapters.entries()) {
    let available = false;
    let reason = adapter.reason || null;
    try {
      available = await adapter.available();
    } catch (error) {
      available = false;
      reason = error.message;
    }
    out.push({ name, label: adapter.label || name, available: !!available, reason: available ? null : reason });
  }
  return out;
}

/**
 * Parse a "host:port" address.
 * @param {string} address
 * @returns {{host: string, port: number}}
 */
function parseAddress(address) {
  const value = String(address || "").trim();
  if (!value) throw new Error("Printer address is empty");
  const index = value.lastIndexOf(":");
  if (index === -1) return { host: value, port: DEFAULT_PORT };
  const host = value.slice(0, index).trim();
  const port = Number(value.slice(index + 1).trim());
  if (!host) throw new Error("Printer address is missing a host");
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid printer port: ${value.slice(index + 1)}`);
  }
  return { host, port };
}

/**
 * TCP transport - a real network printer (or a print server) over raw sockets.
 * Most thermal printers listen on port 9100 (JetDirect / raw).
 */
const tcpTransport = {
  name: "tcp",
  label: "Network (TCP)",
  reason: null,
  available: () => true,

  /**
   * Send bytes to a TCP printer.
   * @param {object} args
   * @returns {Promise<PrintResult>}
   */
  send({ buffer, printer, timeoutMs = DEFAULT_TIMEOUT_MS }) {
    const payload = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
    let target;
    try {
      target = parseAddress(printer && printer.address);
    } catch (error) {
      return Promise.resolve({
        ok: false,
        status: "error",
        transport: "tcp",
        bytes: payload.length,
        error: error.message,
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          socket.destroy();
        } catch (e) {
          /* already gone */
        }
        resolve(result);
      };

      const socket = net.createConnection({ host: target.host, port: target.port });
      const timer = setTimeout(() => {
        done({
          ok: false,
          status: "timeout",
          transport: "tcp",
          bytes: 0,
          error: `Timed out after ${timeoutMs}ms connecting to ${target.host}:${target.port}`,
        });
      }, timeoutMs);

      socket.on("error", (error) => {
        done({
          ok: false,
          status: "error",
          transport: "tcp",
          bytes: 0,
          error: error.message,
          detail: { host: target.host, port: target.port },
        });
      });

      socket.on("connect", () => {
        socket.write(payload, (error) => {
          if (error) {
            done({
              ok: false,
              status: "error",
              transport: "tcp",
              bytes: 0,
              error: error.message,
            });
            return;
          }
          socket.end(() => {
            done({
              ok: true,
              status: "printed",
              transport: "tcp",
              bytes: payload.length,
              detail: { host: target.host, port: target.port },
            });
          });
        });
      });
    });
  },

  /**
   * Ask the printer for its status byte (DLE EOT n). Not every model answers.
   * @param {object} printer
   */
  status(printer, timeoutMs = DEFAULT_TIMEOUT_MS) {
    let target;
    try {
      target = parseAddress(printer && printer.address);
    } catch (error) {
      return Promise.resolve({ ok: false, status: "error", transport: "tcp", bytes: 0, error: error.message });
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          socket.destroy();
        } catch (e) {
          /* already gone */
        }
        resolve(result);
      };
      const socket = net.createConnection({ host: target.host, port: target.port });
      const timer = setTimeout(() => {
        done({ ok: false, status: "timeout", transport: "tcp", bytes: 0, error: "Status request timed out" });
      }, timeoutMs);
      socket.on("error", (error) => {
        done({ ok: false, status: "error", transport: "tcp", bytes: 0, error: error.message });
      });
      socket.on("connect", () => {
        // DLE EOT 1 - request printer status
        socket.write(Buffer.from([0x10, 0x04, 0x01]), (error) => {
          if (error) {
            done({ ok: false, status: "error", transport: "tcp", bytes: 0, error: error.message });
            return;
          }
          socket.once("data", (chunk) => {
            done({
              ok: true,
              status: "printed",
              transport: "tcp",
              bytes: chunk.length,
              detail: { statusByte: chunk[0], host: target.host, port: target.port },
            });
          });
        });
      });
    });
  },
};

/**
 * USB adapter stub. A native adapter (node-usb / print daemon) is required and
 * is not part of this deployment, so the transport reports itself unavailable.
 */
const usbTransport = {
  name: "usb",
  label: "USB",
  reason: "USB printing needs a native host adapter (node-usb or a print daemon) which is not available in this environment",
  available: () => false,
  send: async () => ({
    ok: false,
    status: "transport_unavailable",
    transport: "usb",
    bytes: 0,
    error:
      "USB transport is not available in this environment. Install a native USB print adapter on the host to enable it.",
  }),
  status: async () => ({
    ok: false,
    status: "transport_unavailable",
    transport: "usb",
    bytes: 0,
    error: "USB transport is not available in this environment.",
  }),
};

/**
 * Bluetooth adapter stub. Needs a BLE stack / print daemon that is not part of
 * this deployment.
 */
const bluetoothTransport = {
  name: "bluetooth",
  label: "Bluetooth",
  reason: "Bluetooth printing needs a BLE stack or a print daemon which is not available in this environment",
  available: () => false,
  send: async () => ({
    ok: false,
    status: "transport_unavailable",
    transport: "bluetooth",
    bytes: 0,
    error:
      "Bluetooth transport is not available in this environment. Install a BLE print adapter on the host to enable it.",
  }),
  status: async () => ({
    ok: false,
    status: "transport_unavailable",
    transport: "bluetooth",
    bytes: 0,
    error: "Bluetooth transport is not available in this environment.",
  }),
};

/**
 * Browser fallback: the job stays in the queue and the frontend picks it up
 * and renders it with the browser print dialog.
 */
const browserTransport = {
  name: "browser",
  label: "Browser print",
  reason: null,
  available: () => true,
  send: async ({ buffer, jobId }) => ({
    ok: true,
    status: "queued_for_browser",
    transport: "browser",
    bytes: Buffer.isBuffer(buffer) ? buffer.length : 0,
    detail: { jobId: jobId ?? null },
  }),
  status: async () => ({
    ok: true,
    status: "queued_for_browser",
    transport: "browser",
    bytes: 0,
  }),
};

registerTransport(tcpTransport);
registerTransport(usbTransport);
registerTransport(bluetoothTransport);
registerTransport(browserTransport);

/**
 * Send bytes through a transport.
 * @param {object} args
 * @param {string} args.transport transport name
 * @param {Buffer} args.buffer bytes to send
 * @param {object} args.printer printer config row
 * @param {number} [args.jobId] print job id (browser transport)
 * @param {number} [args.timeoutMs]
 * @returns {Promise<PrintResult>}
 */
async function sendToPrinter({ transport, buffer, printer, jobId, timeoutMs }) {
  const adapter = getTransport(transport);
  if (!adapter) {
    return {
      ok: false,
      status: "transport_unavailable",
      transport: String(transport || ""),
      bytes: 0,
      error: `Unknown print transport: ${transport}`,
    };
  }

  try {
    const available = await adapter.available();
    if (!available) {
      return {
        ok: false,
        status: "transport_unavailable",
        transport: adapter.name,
        bytes: 0,
        error: adapter.reason || `Transport ${adapter.name} is not available in this environment`,
      };
    }
    return await adapter.send({ buffer, printer, jobId, timeoutMs: timeoutMs || DEFAULT_TIMEOUT_MS });
  } catch (error) {
    return {
      ok: false,
      status: "error",
      transport: adapter.name,
      bytes: 0,
      error: error.message,
    };
  }
}

/**
 * Query the printer status through a transport.
 * @param {object} printer
 * @returns {Promise<PrintResult>}
 */
async function printerStatus(printer) {
  const adapter = getTransport(printer && printer.transport);
  if (!adapter || typeof adapter.status !== "function") {
    return {
      ok: false,
      status: "transport_unavailable",
      transport: printer && printer.transport,
      bytes: 0,
      error: `Transport ${printer && printer.transport} cannot report a status`,
    };
  }
  try {
    const available = await adapter.available();
    if (!available) {
      return {
        ok: false,
        status: "transport_unavailable",
        transport: adapter.name,
        bytes: 0,
        error: adapter.reason || `Transport ${adapter.name} is not available in this environment`,
      };
    }
    return await adapter.status(printer);
  } catch (error) {
    return {
      ok: false,
      status: "error",
      transport: adapter.name,
      bytes: 0,
      error: error.message,
    };
  }
}

module.exports = {
  DEFAULT_PORT,
  DEFAULT_TIMEOUT_MS,
  registerTransport,
  getTransport,
  describeTransports,
  parseAddress,
  sendToPrinter,
  printerStatus,
  tcpTransport,
  usbTransport,
  bluetoothTransport,
  browserTransport,
};
