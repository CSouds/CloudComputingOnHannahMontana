// Agents update by pulling this repository's main branch, so its latest commit is the newest version.
const LATEST_COMMIT_URL = 'https://api.github.com/repos/CSouds/CloudComputingOnHannahMontana/commits/main'

// GitHub allows 60 unauthenticated requests an hour, so reuse the answer for a while.
const CACHE_MS = 2 * 60 * 1000
let cached: { sha: string; fetchedAt: number } | null = null

// Returns the full commit SHA of main, or null when GitHub can't be reached.
export async function getLatestAgentVersion(signal?: AbortSignal): Promise<string | null> {
  if (cached && Date.now() - cached.fetchedAt < CACHE_MS) return cached.sha
  try {
    const response = await fetch(LATEST_COMMIT_URL, {
      headers: { Accept: 'application/vnd.github.sha' },
      signal,
    })
    if (!response.ok) return cached?.sha ?? null
    cached = { sha: (await response.text()).trim(), fetchedAt: Date.now() }
    return cached.sha
  } catch {
    return cached?.sha ?? null
  }
}

// Agents report a short SHA; it matches when it is a prefix of the latest full SHA.
export function isUpToDate(agentVersion: string | null, latestSha: string | null): boolean {
  return agentVersion !== null && latestSha !== null && latestSha.startsWith(agentVersion)
}
