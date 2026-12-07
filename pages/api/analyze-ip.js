import axios from "axios";
import { isValidIpAddress, countryCodeToFlag } from "@/utils/emailAnalyzer";

const LOOKUP_TIMEOUT_MS = 5000;

// 수신 경로에는 ::로 줄인 IPv6 도 나오므로 문자 구성만 확인한다
function isLookupableIp(ip) {
  return isValidIpAddress(ip) || (/^[0-9a-fA-F:]{2,39}$/.test(ip) && ip.includes(":"));
}

// ipinfo.io 무토큰 조회
async function lookupWithIpinfo(ip) {
  const { data } = await axios.get(`https://ipinfo.io/${encodeURIComponent(ip)}/json`, {
    timeout: LOOKUP_TIMEOUT_MS,
  });
  if (data.bogon) return { success: false };
  const [latitude, longitude] = String(data.loc || "0,0").split(",").map(Number);
  const countryCode = data.country || "XX";
  return {
    success: true,
    country: countryCode,
    country_code: countryCode,
    region: data.region,
    city: data.city,
    latitude,
    longitude,
    hostname: data.hostname,
    flag: { emoji: countryCodeToFlag(countryCode) },
    connection: { isp: String(data.org || "").replace(/^AS\d+\s*/, "") },
  };
}

async function lookupWithGeojs(ip) {
  const { data } = await axios.get(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`, {
    timeout: LOOKUP_TIMEOUT_MS,
  });
  if (!data || typeof data !== "object" || !data.country_code) throw new Error("geojs 응답 없음");
  return {
    success: true,
    country: data.country,
    country_code: data.country_code,
    region: data.region,
    city: data.city,
    latitude: Number(data.latitude) || 0,
    longitude: Number(data.longitude) || 0,
    flag: { emoji: countryCodeToFlag(data.country_code) },
    connection: { isp: data.organization_name || "" },
  };
}

async function lookupWithIpapiIs(ip) {
  const { data } = await axios.get(`https://api.ipapi.is/?q=${encodeURIComponent(ip)}`, {
    timeout: LOOKUP_TIMEOUT_MS,
  });
  if (!data || typeof data !== "object" || !data.country) throw new Error("ipapi.is 응답 없음");
  if (data.is_bogon) return { success: false };
  return {
    success: true,
    country: data.country,
    country_code: "XX",
    region: data.region,
    city: data.city,
    latitude: Number(data.lat) || 0,
    longitude: Number(data.lon) || 0,
    hostname: data.hostname,
    flag: { emoji: "🏳️" },
    connection: { isp: data.company || "" },
  };
}

async function lookupIp(ip) {
  try {
    const { data } = await axios.get(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      timeout: LOOKUP_TIMEOUT_MS,
    });
    // ipwho.is 는 한도 초과도 success:false 로 돌려준다. 사설 IP 일 때만 그대로 쓴다
    if (data && typeof data === "object") {
      if (data.success === true) return data;
      if (/reserved|private/i.test(String(data.message || ""))) return data;
    }
  } catch (error) {
    console.warn("ipwho.is 조회 실패, ipinfo.io 로 재시도:", error.message);
  }
  // Workers 공용 출구 IP 는 무료 조회처마다 한도에 걸릴 수 있어 차례로 시도한다
  for (const lookup of [lookupWithGeojs, lookupWithIpinfo, lookupWithIpapiIs]) {
    try {
      return await lookup(ip);
    } catch (error) {
      console.warn(`${lookup.name} 조회 실패:`, error.message);
    }
  }
  throw new Error("모든 IP 조회처가 실패했습니다");
}

// Next.js API 라우트 타임아웃 설정 (3분)
export const config = {
  api: {
    responseLimit: false,
    externalResolver: true,
  },
  maxDuration: 180, // 3분
};

export default async function handler(req, res) {
  const { ip } = req.query;

  if (!ip) {
    return res.status(400).json({ error: "IP 주소가 필요합니다." });
  }

  if (!isLookupableIp(String(ip))) {
    return res.status(400).json({ error: "올바른 IP 주소가 아닙니다." });
  }

  try {
    const geoipData = await lookupIp(String(ip));

    // 로컬 IP 또는 사설 IP인 경우
    if (geoipData.success === false) {
      return res.status(200).json({
        ip,
        country: "로컬 네트워크",
        countryCode: "LO",
        flag: "🏠",
        region: "내부망",
        city: "로컬",
        latitude: 0,
        longitude: 0,
        isp: "로컬 네트워크",
        isPrivate: true,
      });
    }

    // flag 속성 안전하게 접근
    const flagEmoji =
      geoipData.flag && geoipData.flag.emoji ? geoipData.flag.emoji : "🏳️";

    // 포트 스캔 정보 요청 (Flask 서버)
    // 포트 스캔 기능은 Vercel 서버리스 환경에서 지원되지 않으므로 비활성화
    let portScanInfo = null;
    console.log("포트 스캔 기능은 서버리스 환경에서 비활성화되었습니다.");

    // 결과 반환
    return res.status(200).json({
      ip,
      country: geoipData.country || "알 수 없음",
      countryCode: geoipData.country_code || "XX",
      flag: flagEmoji,
      region: geoipData.region || "알 수 없음",
      city: geoipData.city || "알 수 없음",
      latitude: geoipData.latitude || 0,
      longitude: geoipData.longitude || 0,
      isp: geoipData.connection?.isp || "알 수 없음",
      hostname: geoipData.hostname || null,
      // VirusTotal 및 Shodan API는 실제 API 키가 필요하므로 추후 구현
      virusTotalUrl: `https://www.virustotal.com/gui/ip-address/${ip}/detection`,
      portScanInfo: portScanInfo,
      isPrivate: false,
    });
  } catch (error) {
    console.error("IP 분석 중 오류 발생:", error);
    // 오류 발생 시 기본 데이터 반환
    return res.status(200).json({
      ip,
      country: "분석 오류",
      countryCode: "XX",
      flag: "❓",
      region: "알 수 없음",
      city: "알 수 없음",
      latitude: 0,
      longitude: 0,
      isp: "알 수 없음",
      error: error.message,
      isError: true,
    });
  }
}
