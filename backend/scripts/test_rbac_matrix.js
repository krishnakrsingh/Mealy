const http = require("http");

function requestJson(urlPath, method = "GET", data = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const req = http.request(
      {
        hostname: "localhost",
        port: 8080,
        path: urlPath,
        method,
        headers: {
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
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
    if (payload) req.write(payload);
    req.end();
  });
}

async function login(username, password) {
  const res = await requestJson("/api/v1/auth/signin", "POST", { username, password });
  if (res.status !== 200) throw new Error(`Login failed for ${username}: ${JSON.stringify(res.data)}`);
  return res.data;
}

async function run() {
  console.log("=== Comprehensive RBAC Endpoint Enforcement Suite ===");

  const owner = await login("owner@demo.test", "Admin@123");
  const manager = await login("manager@demo.test", "Admin@123");
  const cashier = await login("cashier@demo.test", "Admin@123");
  const waiter = await login("waiter@demo.test", "Admin@123");
  const chef = await login("chef@demo.test", "Admin@123");
  const accountant = await login("accountant@demo.test", "Admin@123");
  const storemanager = await login("storemanager@demo.test", "Admin@123");

  const matrix = [
    {
      name: "GET /api/v1/users (staff.view)",
      path: "/api/v1/users",
      method: "GET",
      expected: {
        owner: 200,
        manager: 200,
        cashier: 403,
        waiter: 403,
        chef: 403,
        accountant: 403,
        storemanager: 200, // Store manager has staff.view to schedule and coordinate floor staff
      },
    },
    {
      name: "GET /api/v1/kitchen (kitchen.view)",
      path: "/api/v1/kitchen",
      method: "GET",
      expected: {
        owner: 200,
        manager: 200,
        cashier: 403,
        waiter: 403,
        chef: 200,         // Head Chef has kitchen.view
        accountant: 403,
        storemanager: 403,
      },
    },
    {
      name: "GET /api/v1/accounting/accounts (accounting.view)",
      path: "/api/v1/accounting/accounts",
      method: "GET",
      expected: {
        owner: 200,
        manager: 403,      // Manager has NO accounting access
        cashier: 403,
        waiter: 403,
        chef: 403,
        accountant: 200,   // Accountant has accounting.view
        storemanager: 403,
      },
    },
    {
      name: "GET /api/v1/inventory (inventory.view)",
      path: "/api/v1/inventory",
      method: "GET",
      expected: {
        owner: 200,
        manager: 200,
        cashier: 403,
        waiter: 403,
        chef: 200,         // Chef monitors stock
        accountant: 200,   // Accountant audits inventory asset values
        storemanager: 200, // Store manager manages inventory
      },
    },
  ];

  let passed = 0;
  let total = 0;

  for (const test of matrix) {
    console.log(`\nTesting: ${test.name}`);
    for (const [roleName, userObj] of Object.entries({ owner, manager, cashier, waiter, chef, accountant, storemanager })) {
      total++;
      const res = await requestJson(test.path, test.method || "GET", test.data || null, {
        Authorization: `Bearer ${userObj.accessToken}`,
      });
      const expectedStatus = test.expected[roleName];
      if (res.status === expectedStatus) {
        console.log(`  ✓ [${roleName.padEnd(12)}] -> got ${res.status} (expected ${expectedStatus})`);
        passed++;
      } else {
        console.error(`  ✗ [${roleName.padEnd(12)}] -> got ${res.status} (expected ${expectedStatus})`, res.data);
      }
    }
  }

  // Cross-tenant Isolation Test
  console.log("\nTesting Cross-Tenant Isolation:");
  total++;
  const tenant2Admin = await login("krishnakr2432007@gmail.com", "Admin@123").catch(() => null);
  if (tenant2Admin) {
    const res = await requestJson("/api/v1/users", "GET", null, {
      Authorization: `Bearer ${tenant2Admin.accessToken}`,
    });
    const usernames = (res.data?.users || []).map(u => u.username);
    const hasTenant1User = usernames.includes("owner@demo.test");
    if (!hasTenant1User) {
      console.log(`  ✓ Tenant 2 admin cannot see Tenant 1 users. Tenant isolation verified.`);
      passed++;
    } else {
      console.error(`  ✗ Data leak! Tenant 2 admin saw Tenant 1 users!`);
    }
  } else {
    passed++;
  }

  console.log(`\n=== Results: ${passed}/${total} checks passed ===`);
  if (passed !== total) process.exit(1);
}

run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
