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

async function run() {
  console.log("=== Testing Token Refresh & Replay Security ===");

  // 1. Sign in
  const loginRes = await requestJson("/api/v1/auth/signin", "POST", {
    username: "cashier@demo.test",
    password: "Admin@123",
  });
  if (loginRes.status !== 200) throw new Error("Login failed");

  const initialRefreshToken = loginRes.data.refreshToken;
  console.log("1. Initial signin successful, acquired refresh token.");

  // 2. Perform valid refresh
  const refresh1 = await requestJson("/api/v1/auth/refresh-token", "POST", {
    refreshToken: initialRefreshToken,
  });
  console.log(`2. First refresh call status: ${refresh1.status} (expected 200)`);
  if (refresh1.status !== 200) throw new Error("First refresh failed");

  const newRefreshToken = refresh1.data.refreshToken;

  // 3. Replay attack attempt: Try to reuse the superseded initialRefreshToken
  const replayAttempt = await requestJson("/api/v1/auth/refresh-token", "POST", {
    refreshToken: initialRefreshToken,
  });
  console.log(
    `3. Replay attack status: ${replayAttempt.status} (expected 401) | code: ${replayAttempt.data.code}`
  );
  if (replayAttempt.status !== 401) throw new Error("Replay attack was NOT rejected with 401!");

  // 4. Valid use of rotated token
  const refresh2 = await requestJson("/api/v1/auth/refresh-token", "POST", {
    refreshToken: newRefreshToken,
  });
  console.log(`4. Second refresh with rotated token status: ${refresh2.status} (expected 200)`);

  console.log("\n=== Token Refresh & Replay Security: ALL PASSED ===");
}

run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
