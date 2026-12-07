import Cors from "cors";
import { v4 as uuidv4 } from "uuid";
import {
  analyzeEmailHeader,
  parseEmailBodyAndLinks,
  calculateRiskScore,
  checkBeaconImages,
  getEmailAttachments,
  analyzeEmailIntent,
} from "@/utils/emailAnalyzer";
import { analyzeSenderSignals } from "@/utils/senderSignals";
import { isValidEmailRawData } from "@/utils/validators";
import { guardAnalysisRequest } from "@/utils/analysisGuard";

// API 키 설정 (환경 변수에서 가져오거나 기본값 사용)
const API_KEYS = (process.env.EXTERNAL_API_KEYS || "")
  .split(",")
  .filter(Boolean);
const DEFAULT_API_KEY = process.env.DEFAULT_API_KEY;

const cors = Cors({
  methods: ["POST", "OPTIONS"],
  origin: "*", // 실제 배포 시 허용된 도메인으로 제한해야 합니다
});

function runMiddleware(req, res, fn) {
  return new Promise((resolve, reject) => {
    fn(req, res, (result) => {
      if (result instanceof Error) {
        return reject(result);
      }
      return resolve(result);
    });
  });
}

export default async function handler(req, res) {
  await runMiddleware(req, res, cors);

  if (req.method !== "POST") {
    return res.status(405).json({ error: "허용되지 않는 메소드입니다." });
  }

  try {
    const { rawData, apiKey } = req.body;

    // 설정된 키가 하나도 없으면 undefined === undefined 로 통과하지 않도록 막는다
    const isValidApiKey =
      typeof apiKey === "string" &&
      apiKey.length > 0 &&
      (API_KEYS.length > 0
        ? API_KEYS.includes(apiKey)
        : Boolean(DEFAULT_API_KEY) && apiKey === DEFAULT_API_KEY);

    if (!isValidApiKey) {
      console.warn("유효하지 않은 API 키 요청:", apiKey ? "키 불일치" : "키 없음");
      return res.status(401).json({ error: "유효하지 않은 API 키입니다." });
    }

    if (!rawData || typeof rawData !== "string") {
      return res
        .status(400)
        .json({ error: "이메일 원문 데이터가 필요합니다." });
    }

    const validation = isValidEmailRawData(rawData);
    if (!validation.isValid) {
      return res.status(400).json({
        error: `올바른 이메일 원문 데이터가 아닙니다: ${validation.reason}`,
      });
    }

    // 확장 프로그램 등에 들어간 키는 공개된 것과 같으므로 같은 하루 횟수를 적용한다.
    // 브라우저 위젯을 띄울 수 없는 경로라 사람 확인은 하지 않는다.
    const guard = await guardAnalysisRequest(req, { requireHuman: false });
    if (!guard.ok) {
      return res.status(guard.status).json(guard.body);
    }

    const headerAnalysis = analyzeEmailHeader(rawData);

    let bodyAnalysis = { body: "", links: [] };
    try {
      bodyAnalysis = parseEmailBodyAndLinks(rawData);
    } catch (bodyError) {
      console.error("이메일 본문 분석 오류:", bodyError);
    }

    let attachments = [];
    try {
      attachments = getEmailAttachments(rawData);
    } catch (attachmentError) {
      console.error("첨부 파일 분석 오류:", attachmentError);
    }

    let beacons = [];
    try {
      beacons = checkBeaconImages(bodyAnalysis.htmlBody || bodyAnalysis.body);
    } catch (beaconError) {
      console.error("비콘 이미지 체크 오류:", beaconError);
    }

    const senderSignals = analyzeSenderSignals({
      ...headerAnalysis,
      links: bodyAnalysis.links,
    });

    let llmAnalysis = null;
    try {
      if (bodyAnalysis.body) {
        llmAnalysis = await analyzeEmailIntent(bodyAnalysis.body, {
          ...headerAnalysis,
          links: bodyAnalysis.links,
          senderSignals,
        });
      }
    } catch (llmError) {
      console.error("LLM 이메일 내용 분석 오류:", llmError);
    }

    const id = uuidv4();

    const analysisData = {
      ...headerAnalysis,
      body: bodyAnalysis.body,
      links: bodyAnalysis.links,
      attachments,
      beacons,
      llmAnalysis,
      senderSignals,
      timestamp: new Date().toISOString(),
      source: "external-api",
    };

    const riskAnalysis = calculateRiskScore(
      { ...headerAnalysis, llmAnalysis, senderSignals },
      { ...bodyAnalysis, llmAnalysis },
      attachments,
      beacons
    );

    // 개인정보 보호: 서버 저장 없이 결과 즉시 반환
    const finalResult = {
      ...analysisData,
      risk: riskAnalysis,
      id,
    };

    const baseUrl =
      process.env.NEXT_PUBLIC_BASE_URL || "https://mail.n2f.site";
    const resultUrl = `${baseUrl}/naver/email/${id}`;

    return res.status(200).json({
      success: true,
      storage: "session-only",
      id,
      resultUrl,
      result: finalResult,
      quota: guard.quota,
      message: "분석이 완료되었습니다.",
    });
  } catch (error) {
    console.error("이메일 분석 오류:", error);
    return res.status(500).json({ error: "서버 내부 오류가 발생했습니다." });
  }
}
