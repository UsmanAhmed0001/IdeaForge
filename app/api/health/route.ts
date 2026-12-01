import { NextRequest } from 'next/server';
import { sourceHealth } from '@/lib/buzz';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Which buzz sources this server can reach right now. Open /api/health?q=some+topic
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q')?.slice(0, 60) || 'climate change';
  return Response.json({ topic: q, sources: await sourceHealth(q) });
}
