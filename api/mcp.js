// Vercel 함수 진입점. 빌드(npm run build)로 만든 dist/를 쓴다.
import { handleMcp } from "../dist/handler.js";

export function POST(request) {
  return handleMcp(request);
}

export function GET(request) {
  return handleMcp(request);
}
