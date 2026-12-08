// The three shapes of request this extension makes, each answered as
// `{ status, data, body }`; `data` is null when the body is not JSON.

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function answer(promise) {
  const res = await promise;
  const body = typeof res?.body === "string" ? res.body : String(res?.body ?? "");
  return { status: Number(res?.status) || 0, data: parseJson(body), body, headers: res?.headers ?? {} };
}

export async function getJson(ctx, url, headers = {}, timeoutMs = 20000) {
  return answer(ctx.call("http.get", { url, headers, timeoutMs }));
}

export async function postJson(ctx, url, body, headers = {}, timeoutMs = 20000) {
  return answer(
    ctx.call("http.post", {
      url,
      body,
      headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
      timeoutMs,
    }),
  );
}

export async function postForm(ctx, url, fields, timeoutMs = 20000) {
  const body = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");
  return answer(
    ctx.call("http.post", {
      url,
      body,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      timeoutMs,
    }),
  );
}
