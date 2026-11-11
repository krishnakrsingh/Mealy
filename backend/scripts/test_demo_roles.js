const http = require("http");

const roles = [
  { username: "owner@demo.test", pass: "Admin@123", expectedMinPerms: 100 },
  { username: "manager@demo.test", pass: "Admin@123", expectedMinPerms: 70 },
  { username: "cashier@demo.test", pass: "Admin@123", expectedMinPerms: 20 },
  { username: "waiter@demo.test", pass: "Admin@123", expectedMinPerms: 10 },
  { username: "chef@demo.test", pass: "Admin@123", expectedMinPerms: 10 },
  { username: "accountant@demo.test", pass: "Admin@123", expectedMinPerms: 15 },
  { username: "storemanager@demo.test", pass: "Admin@123", expectedMinPerms: 10 },
];

function postJson(urlPath, data, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(data);
    const req = http.request(
      {
        hostname: "localhost",
        port: 8080,
        path: urlPath,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          ...headers,
        },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          let parsed = {};
          try {
            parsed = JSON.parse(body);
          } catch {
            parsed = { raw: body };
          }
          resolve({ status: res.statusCode, headers: res.headers, data: parsed });
        });
      }
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function getJson(urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "localhost",
        port: 8080,
        path: urlPath,
        method: "GET",
        headers,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          let parsed = {};
          try {
            parsed = JSON.parse(body);
          } catch {
            parsed = { raw: body };
          }
          resolve({ status: res.statusCode, headers: res.headers, data: parsed });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function run() {
  console.log("=== Testing 7 Demo Roles Sign In and RBAC Enforcement ===");
  for (const r of roles) {
    const res = await postJson("/api/v1/auth/signin", {
      username: r.username,
      password: r.pass,
    });
    if (res.status !== 200) {
      console.error(`FAIL: ${r.username} status: ${res.status}`, res.data);
      continue;
    }
    const user = res.data.user;
    const perms = user.permissions || [];
    console.log(
      `✓ ${r.username.padEnd(25)} status: 200 | Role: ${user.role.padEnd(12)} | Permissions count: ${String(perms.length).padStart(3)} | scope field exists: ${"scope" in user}`
    );

    // Test token refresh
    const refreshRes = await postJson("/api/v1/auth/refresh-token", {
      refreshToken: res.data.refreshToken,
    });
    if (refreshRes.status !== 200) {
      console.error(`  REFRESH FAIL: ${r.username}`, refreshRes.data);
    } else {
      console.log(`  ✓ Refresh token rotation OK for ${r.username}`);
    }

    // Test positive vs negative endpoint authorization
    const authHeader = { Authorization: `Bearer ${res.data.accessToken}` };

    // 1. Settings endpoint (requires 'settings.view')
    const settingsRes = await getJson("/api/v1/settings/store-setting", authHeader);

    // 2. Users endpoint (requires 'users.view')
    const usersRes = await getJson("/api/v1/users", authHeader);

    // 3. Orders endpoint (requires 'orders.view')
    const ordersRes = await getJson("/api/v1/orders", authHeader);

    console.log(
      `  API Checks -> /settings/store-setting: ${settingsRes.status} | /users: ${usersRes.status} | /orders: ${ordersRes.status}`
    );
  }
}

run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
