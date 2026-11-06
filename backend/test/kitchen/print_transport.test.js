const test = require("node:test");
const assert = require("node:assert/strict");

const transport = require("../../src/services/print_transport.service");

test("transport: printer addresses are parsed as host:port", () => {
  assert.deepEqual(transport.parseAddress("192.168.1.50:9100"), { host: "192.168.1.50", port: 9100 });
  assert.deepEqual(transport.parseAddress("printer.local:9125"), { host: "printer.local", port: 9125 });
  assert.deepEqual(transport.parseAddress("192.168.1.50"), { host: "192.168.1.50", port: 9100 });
  assert.throws(() => transport.parseAddress(""), /empty/);
  assert.throws(() => transport.parseAddress("host:notaport"), /Invalid printer port/);
});

test("transport: USB reports transport_unavailable instead of a silent success", async () => {
  const result = await transport.sendToPrinter({
    transport: "usb",
    buffer: Buffer.from([0x01]),
    printer: { address: "1234:5678" },
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "transport_unavailable");
  assert.equal(result.transport, "usb");
  assert.match(result.error, /not available in this environment/i);
});

test("transport: bluetooth reports transport_unavailable instead of a silent success", async () => {
  const result = await transport.sendToPrinter({
    transport: "bluetooth",
    buffer: Buffer.from([0x01]),
    printer: { address: "AA:BB:CC:DD:EE:FF" },
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "transport_unavailable");
  assert.equal(result.transport, "bluetooth");
  assert.match(result.error, /not available in this environment/i);
});

test("transport: an unknown transport is reported, never ignored", async () => {
  const result = await transport.sendToPrinter({
    transport: "carrier-pigeon",
    buffer: Buffer.from([0x01]),
    printer: {},
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "transport_unavailable");
  assert.match(result.error, /Unknown print transport/);
});

test("transport: the browser transport queues the job for the frontend", async () => {
  const result = await transport.sendToPrinter({
    transport: "browser",
    buffer: Buffer.from([0x01, 0x02]),
    printer: {},
    jobId: 42,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "queued_for_browser");
  assert.equal(result.bytes, 2);
  assert.equal(result.detail.jobId, 42);
});

test("transport: TCP is the only transport that can reach hardware", async () => {
  const transports = await transport.describeTransports();
  const byName = Object.fromEntries(transports.map((entry) => [entry.name, entry]));

  assert.equal(byName.tcp.available, true);
  assert.equal(byName.browser.available, true);
  assert.equal(byName.usb.available, false);
  assert.equal(byName.bluetooth.available, false);
  assert.ok(byName.usb.reason);
  assert.ok(byName.bluetooth.reason);
});

test("transport: a custom adapter can be registered", async () => {
  transport.registerTransport({
    name: "test-adapter",
    label: "Test",
    available: () => true,
    send: async ({ buffer }) => ({ ok: true, status: "printed", transport: "test-adapter", bytes: buffer.length }),
  });

  const result = await transport.sendToPrinter({
    transport: "test-adapter",
    buffer: Buffer.from([0x01, 0x02, 0x03]),
    printer: {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.bytes, 3);
});
