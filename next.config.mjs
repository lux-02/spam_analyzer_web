import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false, // HMR 안정성을 위해 일시적으로 비활성화
  serverRuntimeConfig: {
    bodyParser: {
      sizeLimit: "10mb",
    },
    responseLimit: "10mb",
  },
  // 이미지 도메인 설정
  images: {
    // Workers 에는 next/image 최적화 서버가 없다. 원본 이미지를 그대로 쓴다.
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "storage.googleapis.com",
        port: "",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "via.placeholder.com",
        port: "",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "fonts.gstatic.com",
        port: "",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "shared-whale.pstatic.net",
        port: "",
        pathname: "/**",
      },
    ],
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET,POST,OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "Content-Type" },
        ],
      },
      // 분석 결과 페이지는 브라우저 세션 전용이라 검색 색인에서 뺀다(로딩 화면도 포함)
      {
        source: "/naver/email/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      // HTTP 환경에서는 Cross-Origin-Opener-Policy 헤더를 제거하여 경고 해결
      ...(process.env.NODE_ENV === "production" && process.env.HTTPS === "true"
        ? [
            {
              source: "/(.*)",
              headers: [
                {
                  key: "Cross-Origin-Embedder-Policy",
                  value: "unsafe-none",
                },
                {
                  key: "Cross-Origin-Opener-Policy",
                  value: "same-origin-allow-popups",
                },
              ],
            },
          ]
        : []),
    ];
  },
  webpack: (config) => {
    // Leaflet 모듈이 SSR과 충돌하지 않도록 설정
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      tls: false,
      net: false,
    };
    return config;
  },
  // (Cloudflare) 예전 `env` 블록은 VIRUSTOTAL_API_KEY 등을 빌드 때 번들에 박아 넣었다.
  // Workers 에서는 서버 코드가 런타임 시크릿(process.env)을 직접 읽도록 뺐다.
  // ESLint 설정 - 빌드 시 경고와 오류 무시
  eslint: {
    ignoreDuringBuilds: true,
  },
  // 개발 환경 최적화
  experimental: {
    optimizeCss: false, // CSS 최적화 비활성화로 HMR 안정성 향상
  },
  // 개발 서버 설정
  ...(process.env.NODE_ENV === "development" && {
    devIndicators: {
      buildActivity: true,
      buildActivityPosition: "bottom-right",
    },
  }),
  // 컴파일러 설정
  compiler: {
    removeConsole:
      process.env.NODE_ENV === "production"
        ? {
            exclude: ["error"],
          }
        : false,
  },
};

export default nextConfig;

initOpenNextCloudflareForDev();
