/**
 * 발신자 위장 신호 검사
 *
 * SPF·DKIM·DMARC 는 "그 도메인에서 보낸 메일이 맞는가"만 답한다.
 * 공격자가 자기 도메인을 새로 사서 인증을 다 맞추면 모두 통과하므로,
 * 표시된 브랜드와 실제 도메인이 맞는지, 답장 주소가 어디로 가는지,
 * 어떤 경로로 들어왔는지를 따로 본다.
 */

// 브랜드 이름 뒤에 한글·영문이 더 붙으면 다른 이름으로 본다(카카오게임즈, 농협몰 등).
// JS 의 \b 는 한글을 단어 문자로 보지 않으므로 직접 경계를 둔다.
const END = "(?![가-힣A-Za-z])";
const name = (source) => new RegExp(`(?<![가-힣A-Za-z])(?:${source})${END}`, "i");

// 한국에서 자주 사칭되는 브랜드와 공식 메일·웹 도메인.
// names 는 보낸 사람 표시 이름 전체와 제목 맨 앞 대괄호 꼬리표에서만 찾는다.
// 본문이나 제목 중간의 언급(쇼핑몰의 카드 할인 안내 등)은 사칭으로 보지 않는다.
export const BRANDS = [
  { name: "BC카드", names: name("BC\\s?카드|비씨\\s?카드|BC\\s?card"), exact: /^BC$/i, domains: ["bccard.com", "bccard.co.kr", "paybooc.co.kr"] },
  { name: "KB국민카드", names: name("KB\\s?국민(?:카드|은행)?|국민(?:카드|은행)"), domains: ["kbcard.com", "kbstar.com", "kbfg.com"] },
  { name: "신한카드", names: name("신한(?:카드|은행)"), domains: ["shinhancard.com", "shinhan.com"] },
  { name: "삼성카드", names: name("삼성카드"), domains: ["samsungcard.com", "samsungcard.co.kr"] },
  { name: "현대카드", names: name("현대카드"), domains: ["hyundaicard.com"] },
  { name: "롯데카드", names: name("롯데카드"), domains: ["lottecard.co.kr"] },
  { name: "하나카드", names: name("하나(?:카드|은행)"), domains: ["hanacard.co.kr", "hanabank.com", "kebhana.com"] },
  { name: "우리카드", names: name("우리(?:카드|은행)"), domains: ["wooricard.com", "wooribank.com"] },
  { name: "NH농협", names: name("(?:NH\\s?)?농협(?:카드|은행)|NH\\s?(?:카드|은행)"), domains: ["nonghyup.com", "nhbank.com", "nhcard.co.kr"] },
  { name: "네이버", names: name("네이버(?:\\s?페이)?|naver(?:\\s?pay)?"), domains: ["naver.com", "navercorp.com", "naver.net", "webtoons.com", "ncloud.com", "naverpay.com"] },
  { name: "카카오", names: name("카카오(?:톡|뱅크|페이)?|kakao(?:\\s?(?:talk|bank|pay))?"), domains: ["kakao.com", "kakaocorp.com", "kakaobank.com", "kakaopay.com", "kakaomobility.com", "kakaoenterprise.com", "daum.net"] },
  { name: "토스", names: name("토스(?:뱅크|페이)?"), domains: ["toss.im", "tossbank.com", "tosspayments.com"] },
  { name: "쿠팡", names: name("쿠팡|coupang"), domains: ["coupang.com", "coupangcorp.com"] },
  { name: "우체국", names: name("우체국(?:택배|은행)?|우정사업본부"), domains: ["epost.go.kr", "koreapost.go.kr", "epostbank.go.kr"] },
  { name: "CJ대한통운", names: name("CJ\\s?대한통운|대한통운"), domains: ["cjlogistics.com"] },
  { name: "국세청", names: name("국세청|홈택스"), domains: ["nts.go.kr", "hometax.go.kr"] },
  { name: "경찰청", names: name("경찰청"), domains: ["police.go.kr"] },
];

// 두 단계 공공·국가 도메인(co.kr 등)은 세 마디까지 본다
const SECOND_LEVEL_SUFFIXES = new Set([
  "co.kr", "go.kr", "or.kr", "ne.kr", "ac.kr", "re.kr", "pe.kr", "ms.kr", "hs.kr",
  "co.jp", "ne.jp", "or.jp", "co.uk", "org.uk", "ac.uk", "com.au", "com.cn", "com.hk", "com.sg", "com.tw",
]);

const MAX_HEADER_LENGTH = 300;

// 개인도 쓰는 웹메일. 작은 가게가 답장 주소로 흔히 쓰므로 브랜드 도용으로 보지 않는다
const WEBMAIL_DOMAINS = new Set(["naver.com", "daum.net", "hanmail.net", "kakao.com", "gmail.com", "nate.com", "outlook.com", "hotmail.com", "icloud.com"]);

function stripQuoted(text) {
  // 자르지 않고 전체를 본다. 앞부분만 보면 긴 표시 이름 뒤에 숨긴 실제 주소를 놓친다
  return String(text || "").replace(/"(?:[^"\\]|\\.)*"/g, " ");
}

// 실제 주소는 마지막 <...> 안에 있다. 표시 이름에 넣은 가짜 주소에 속지 않도록 마지막 것을 쓴다
export function extractAddressDomain(header) {
  const text = stripQuoted(header);
  const angled = [...text.matchAll(/<\s*[^<>@\s]+@([^<>\s]+)\s*>/g)].pop();
  const bare = text.match(/[^\s<>"'@,;]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
  const domain = angled?.[1] || bare?.[1] || "";
  return domain.toLowerCase().replace(/\.$/, "");
}

export function baseDomain(domain) {
  const labels = String(domain || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  return SECOND_LEVEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join(".") : lastTwo;
}

function urlHost(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (_) {
    return "";
  }
}

// 마지막 <주소> 앞까지가 표시 이름
function displayName(fromHeader) {
  const text = String(fromHeader || "");
  const idx = text.lastIndexOf("<");
  return (idx > 0 ? text.slice(0, idx) : "").replace(/^["'\s]+|["'\s]+$/g, "").trim().slice(0, MAX_HEADER_LENGTH);
}

// 제목 앞에 붙은 꼬리표를 모두 읽는다. 법정 표기인 [광고] 뒤에 브랜드를 붙이는 경우가 있다
function subjectTags(subject) {
  const lead = String(subject || "").match(/^(?:\s*[[【(][^\]】)]{1,30}[\]】)])+/)?.[0] || "";
  return [...lead.matchAll(/[[【(]\s*([^\]】)]{1,30})[\]】)]/g)].map((m) => m[1]);
}

function belongsTo(domain, officialDomains) {
  const base = baseDomain(domain);
  return officialDomains.some((official) => base === baseDomain(official));
}

export function detectBrand(subject, fromHeader) {
  const candidates = [displayName(fromHeader), ...subjectTags(subject)].filter(Boolean);
  return (
    BRANDS.find((brand) =>
      candidates.some((text) => brand.names.test(text) || Boolean(brand.exact?.test(text)))
    ) || null
  );
}

function brandOwning(domain) {
  return BRANDS.find((brand) => belongsTo(domain, brand.domains)) || null;
}

function sameOwner(domainA, domainB) {
  if (baseDomain(domainA) === baseDomain(domainB)) return true;
  const owner = brandOwning(domainA);
  return Boolean(owner && belongsTo(domainB, owner.domains));
}

/**
 * @param {Object} input - analyzeEmailHeader 결과 + links
 * @returns {Array<{id:string,title:string,description:string,points:number}>}
 */
export function analyzeSenderSignals({ from, replyTo, subject, receivedHeaders, links } = {}) {
  const signals = [];
  const fromDomain = extractAddressDomain(from);
  const replyDomain = extractAddressDomain(replyTo);
  const brand = detectBrand(subject, from);
  const impersonating = Boolean(brand && fromDomain && !belongsTo(fromDomain, brand.domains));

  if (impersonating) {
    signals.push({
      id: "brand_impersonation",
      title: "브랜드 사칭 도메인",
      description: `${brand.name} 메일처럼 보이지만 실제로 보낸 도메인은 ${fromDomain}입니다. ${brand.name}의 공식 도메인(${brand.domains.join(", ")})이 아닙니다.`,
      points: 35,
    });
  }

  // 표시 이름 안에 다른 주소를 적어 실제 주소를 가리는 수법
  const nameDomain = extractAddressDomain(displayName(from).replace(/^"|"$/g, ""));
  if (nameDomain && fromDomain && !sameOwner(nameDomain, fromDomain)) {
    signals.push({
      id: "display_name_address",
      title: "표시 이름 속 가짜 주소",
      description: `보낸 사람 이름에 ${nameDomain} 주소를 적어 두었지만 실제 주소는 ${fromDomain}입니다.`,
      points: 30,
    });
  }

  if (replyDomain && fromDomain && !sameOwner(replyDomain, fromDomain)) {
    const replyBrand = brandOwning(replyDomain);
    const borrowsBrand = Boolean(
      replyBrand && !WEBMAIL_DOMAINS.has(baseDomain(replyDomain)) && !belongsTo(fromDomain, replyBrand.domains)
    );
    signals.push({
      id: "reply_to_mismatch",
      title: "답장 주소 위장",
      description: borrowsBrand
        ? `답장 주소는 ${replyBrand.name} 공식 도메인(${replyDomain})인데 실제 발신은 ${fromDomain}입니다. 진짜 주소를 섞어 믿게 만드는 수법입니다.`
        : `답장이 보낸 곳(${fromDomain})이 아닌 다른 도메인(${replyDomain})으로 갑니다. 대행사 발송 메일에서도 흔해 이것만으로 위험하다고 보지는 않습니다.`,
      points: borrowsBrand ? 30 : 5,
    });
  }

  if (impersonating) {
    const foreignHosts = [
      ...new Set(
        (links || [])
          .map((link) => urlHost(link.url))
          .filter((host) => host && !belongsTo(host, brand.domains) && baseDomain(host) !== baseDomain(fromDomain))
      ),
    ].slice(0, 5);
    if (foreignHosts.length > 0) {
      signals.push({
        id: "foreign_link_under_brand",
        title: "공식 도메인이 아닌 링크",
        description: `${brand.name} 메일처럼 꾸몄지만 링크는 공식 도메인이 아닌 ${foreignHosts.join(", ")}(으)로 연결됩니다.`,
        points: 15,
      });
    }
  }

  // 호스트 이름은 보낸 쪽이 정하는 값이라 약한 신호로만 쓴다
  const torHop = (receivedHeaders || []).find((line) => /tor-?exit/i.test(line));
  if (torHop) {
    signals.push({
      id: "tor_relay",
      title: "익명 네트워크(Tor) 경유",
      description: "메일이 Tor 출구 노드를 거쳐 발송됐습니다. 기업의 정상 발송 경로에서는 보기 어려운 흔적입니다.",
      points: 15,
    });
  }

  return signals;
}
