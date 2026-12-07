// 실행: npm test (node --test)
// 2026-12-07 BC카드 사칭 메일이 10점 '정상'으로 나온 사고를 다시 막기 위한 회귀 테스트
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  analyzeEmailHeader,
  parseEmailBodyAndLinks,
  calculateRiskScore,
  checkBeaconImages,
} from "../../utils/emailAnalyzer.js";
import {
  analyzeSenderSignals,
  extractAddressDomain,
  baseDomain,
} from "../../utils/senderSignals.js";

const fixture = (name) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8");

const LEGIT_AI = { intent: "legitimate", confidence: 0.65 };

function analyze(raw, llmAnalysis = LEGIT_AI) {
  const header = analyzeEmailHeader(raw);
  const body = parseEmailBodyAndLinks(raw);
  const beacons = checkBeaconImages(body.htmlBody || body.body);
  const senderSignals = analyzeSenderSignals({ ...header, links: body.links });
  const risk = calculateRiskScore(
    { ...header, llmAnalysis, senderSignals },
    { ...body, llmAnalysis },
    [],
    beacons
  );
  return { header, body, senderSignals, risk };
}

test("인증 결과를 끝까지 읽는다 (dmarc=pass 를 pa 로 자르지 않음)", () => {
  const { header } = analyze(fixture("bc-card-impersonation.eml"));
  assert.equal(header.spf, "pass");
  assert.equal(header.dkim, "pass");
  assert.equal(header.dmarc, "pass");
  assert.match(header.replyTo, /portal@bccard\.com/);
});

test("quoted-printable 줄바꿈에 잘리지 않은 링크를 뽑는다", () => {
  const { body } = analyze(fixture("bc-card-impersonation.eml"));
  const urls = body.links.map((l) => l.url);
  assert.ok(urls.includes("https://violet.proforwade.ink/xxxxxxxxx1"), urls.join("\n"));
  assert.ok(urls.every((u) => !u.endsWith("=")), urls.join("\n"));
});

test("BC카드 사칭 메일을 위험으로 판정한다 (AI 가 정상이라 해도)", () => {
  const { senderSignals, risk } = analyze(fixture("bc-card-impersonation.eml"));
  const ids = senderSignals.map((s) => s.id);
  assert.ok(ids.includes("brand_impersonation"), ids.join(","));
  assert.ok(ids.includes("reply_to_mismatch"), ids.join(","));
  assert.ok(ids.includes("foreign_link_under_brand"), ids.join(","));
  assert.ok(ids.includes("tor_relay"), ids.join(","));
  assert.equal(risk.riskLevel, "high");
  assert.ok(risk.score >= 70, `score ${risk.score}`);
  assert.ok(!risk.factors.includes("발신자 도메인 불일치"), risk.factors.join(","));
});

const legitRaw = [
  "Return-Path: <notice@bccard.com>",
  "Authentication-Results: mx.naver.com; spf=pass smtp.mailfrom=notice@bccard.com; dkim=pass header.i=@bccard.com; dmarc=pass (p=REJECT) header.from=bccard.com",
  "Received: from mail.bccard.com (mail.bccard.com [203.0.113.10]) by mx.naver.com with ESMTP",
  "From: BC카드 <notice@bccard.com>",
  "Reply-To: BC카드 고객센터 <help@mail.bccard.com>",
  "Subject: [BC카드] 12월 이용대금 명세서",
  "Content-Type: text/html; charset=utf-8",
  "",
  '<p>12월 명세서입니다. <a href="https://www.bccard.com/statement">명세서 보기</a></p>',
  "",
].join("\r\n");

test("공식 도메인에서 온 BC카드 메일은 사칭으로 보지 않는다", () => {
  const { senderSignals, risk } = analyze(legitRaw);
  assert.deepEqual(senderSignals.map((s) => s.id), []);
  assert.equal(risk.riskLevel, "low");
});

test("주소와 도메인 추출", () => {
  assert.equal(extractAddressDomain("BC <info@DCBCweb.com>"), "dcbcweb.com");
  assert.equal(extractAddressDomain("<info@dcbcweb.com>"), "dcbcweb.com");
  assert.equal(extractAddressDomain("없음"), "");
  assert.equal(baseDomain("mail.bccard.com"), "bccard.com");
  assert.equal(baseDomain("www.lottecard.co.kr"), "lottecard.co.kr");
});

// ---- 2026-12-07 코드 리뷰 지적 회귀 테스트 ----
const mail = ({ from, replyTo, subject, html = "<p>안내</p>", returnPath, extraHeaders = [] }) =>
  [
    returnPath && `Return-Path: ${returnPath}`,
    "Authentication-Results: mx.naver.com; spf=pass; dkim=pass; dmarc=pass",
    `From: ${from}`,
    replyTo && `Reply-To: ${replyTo}`,
    `Subject: ${subject}`,
    ...extraHeaders,
    "Content-Type: text/html; charset=utf-8",
    "",
    html,
    "",
  ].filter(Boolean).join("\r\n");

const signalIds = (raw) => analyze(raw).senderSignals.map((s) => s.id);

test("표시 이름에 공식 주소를 넣어도 실제 주소로 판단한다", () => {
  const raw = mail({ from: '"BC카드 <no@bccard.com>" <a@evil-bc.com>', subject: "[BC카드] 안내" });
  assert.equal(extractAddressDomain('"BC카드 <no@bccard.com>" <a@evil-bc.com>'), "evil-bc.com");
  const ids = signalIds(raw);
  assert.ok(ids.includes("brand_impersonation"), ids.join(","));
  assert.ok(ids.includes("display_name_address"), ids.join(","));
});

test("쇼핑몰 메일 제목의 카드사 할인 문구는 사칭으로 보지 않는다", () => {
  for (const subject of ["[G마켓] 삼성카드 7% 즉시할인", "주문하신 상품이 CJ대한통운으로 발송되었습니다", "우리 카드 혜택 정리", "선물 하나 카드로 결제하세요"]) {
    assert.deepEqual(signalIds(mail({ from: "G마켓 <news@gmarket.co.kr>", subject })), [], subject);
  }
});

test("계열사 메일을 모회사 사칭으로 보지 않는다", () => {
  assert.deepEqual(signalIds(mail({ from: "카카오게임즈 <news@kakaogames.com>", subject: "[카카오게임즈] 업데이트" })), []);
  assert.deepEqual(signalIds(mail({ from: "NH농협몰 <mall@nonghyupmall.com>", subject: "[NH농협몰] 특가" })), []);
});

test("한글 브랜드 이름만 표시 이름에 써도 잡는다", () => {
  const ids = signalIds(mail({ from: "네이버 <help@naver-secure.top>", subject: "로그인 확인" }));
  assert.ok(ids.includes("brand_impersonation"), ids.join(","));
});

test("같은 회사 도메인끼리의 답장 주소는 위장으로 보지 않는다", () => {
  const ids = signalIds(mail({ from: "BC카드 <news@bccard.com>", replyTo: "<cs@bccard.co.kr>", subject: "[BC카드] 소식" }));
  assert.deepEqual(ids, []);
});

test("첨부가 있는 중첩 multipart 메일에서도 링크를 뽑는다", () => {
  const raw = [
    "From: BC카드 <info@dcbcweb.com>",
    "Subject: [BC카드] 확인",
    'Content-Type: multipart/mixed; boundary="outer"',
    "",
    "--outer",
    'Content-Type: multipart/alternative; boundary="inner"',
    "",
    "--inner",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "확인하세요",
    "--inner",
    "Content-Type: text/html; charset=utf-8",
    "",
    '<a href="https://evil.example.top/login">확인</a>',
    "--inner--",
    "--outer",
    'Content-Type: application/pdf; name="a.pdf"',
    'Content-Disposition: attachment; filename="a.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    "JVBERi0xLjQK",
    "--outer--",
    "",
  ].join("\r\n");
  const { body, senderSignals } = analyze(raw);
  assert.ok(body.links.some((l) => l.url === "https://evil.example.top/login"), JSON.stringify(body.links));
  assert.ok(senderSignals.some((s) => s.id === "foreign_link_under_brand"));
});

test("의심 링크 점수는 많아도 30점까지만 더한다", () => {
  const html = Array.from({ length: 6 }, (_, i) => `<a href="https://bit.ly/x${i}">링크</a>`).join(" ");
  const { risk } = analyze(mail({ from: "뉴스 <news@example.com>", subject: "주간 소식", html }), null);
  assert.ok(risk.score <= 30, `score ${risk.score}`);
});

test("긴 표시 이름 뒤에 숨긴 실제 주소도 읽는다", () => {
  const pad = "가".repeat(800);
  for (const from of [`"BC카드 <no@bccard.com>${pad}" <a@evil.com>`, `BC카드 ${pad} <a@evil.com>`]) {
    assert.equal(extractAddressDomain(from), "evil.com");
    const ids = signalIds(mail({ from, subject: "안내" }));
    assert.ok(ids.includes("brand_impersonation"), ids.join(","));
  }
});

test("[광고] 꼬리표 뒤의 브랜드 꼬리표도 본다", () => {
  const ids = signalIds(mail({ from: "고객센터 <cs@evil.com>", subject: "[광고] [BC카드] 확인" }));
  assert.ok(ids.includes("brand_impersonation"), ids.join(","));
});

test("계열사 표시 이름과 BC로 시작하는 다른 회사는 사칭으로 보지 않는다", () => {
  assert.deepEqual(signalIds(mail({ from: "네이버 웹툰 <noreply@webtoons.com>", subject: "새 회차" })), []);
  assert.deepEqual(signalIds(mail({ from: "카카오 T <noreply@kakaomobility.com>", subject: "영수증" })), []);
  assert.deepEqual(signalIds(mail({ from: "BC Hydro <billing@bchydro.com>", subject: "Bill" })), []);
});

test("답장 주소가 개인 웹메일이면 브랜드 도용으로 보지 않는다", () => {
  const { senderSignals, risk } = analyze(mail({ from: "마이샵 <news@myshop.co.kr>", replyTo: "<myshop@naver.com>", subject: "신상품 안내" }));
  assert.deepEqual(senderSignals.map((s) => [s.id, s.points]), [["reply_to_mismatch", 5]]);
  assert.equal(risk.riskLevel, "low");
});

// ---- 2026-12-08 gpt-6-luna 교체 ----
import { analyzeEmailIntent } from "../../utils/emailAnalyzer.js";

async function withFakeOpenAI(responses, run) {
  const bodies = [];
  const realFetch = globalThis.fetch;
  const env = { key: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL };
  process.env.OPENAI_API_KEY = "test-key";
  delete process.env.OPENAI_MODEL;
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    const next = responses.shift();
    return new Response(JSON.stringify(next.body), { status: next.status });
  };
  try {
    return { result: await run(), bodies };
  } finally {
    globalThis.fetch = realFetch;
    if (env.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = env.key;
    if (env.model !== undefined) process.env.OPENAI_MODEL = env.model;
  }
}

const okReply = {
  model: "gpt-6-luna",
  choices: [{ message: { content: JSON.stringify({ intent: "phishing", confidence: 0.9, reasoning: "사칭", redFlags: [], recommendation: "삭제" }) } }],
};

test("기본 모델은 gpt-6-luna, 추론 강도 low, temperature 없음", async () => {
  const { result, bodies } = await withFakeOpenAI([{ status: 200, body: okReply }], () => analyzeEmailIntent("본문"));
  assert.equal(bodies[0].model, "gpt-6-luna");
  assert.equal(bodies[0].reasoning_effort, "low");
  assert.equal("temperature" in bodies[0], false);
  assert.equal(result.intent, "phishing");
  assert.equal(result.model, "gpt-6-luna");
});

test("모델이 reasoning_effort 를 거부하면 빼고 다시 요청한다", async () => {
  const rejected = { error: { message: "Unsupported value: 'low'", param: "reasoning_effort" } };
  const { result, bodies } = await withFakeOpenAI(
    [{ status: 400, body: rejected }, { status: 200, body: okReply }],
    () => analyzeEmailIntent("본문")
  );
  assert.equal(bodies.length, 2);
  assert.equal("reasoning_effort" in bodies[1], false);
  assert.equal(result.intent, "phishing");
});
