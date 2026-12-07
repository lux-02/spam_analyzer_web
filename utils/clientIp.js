/**
 * 요청자의 IP. Cloudflare 는 cf-connecting-ip 에 실제 접속 IP 를 넣는다.
 * x-forwarded-for 첫 값은 클라이언트가 보낸 값이 남을 수 있어 그다음으로만 쓴다.
 * @param {Object} req - Next.js request 객체
 * @returns {string}
 */
export function getClientIp(req) {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) {
    return cfIp.trim();
  }
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}
