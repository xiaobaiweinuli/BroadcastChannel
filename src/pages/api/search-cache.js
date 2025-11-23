// Global search cache for all types of searches
// This cache stores posts indexed by search query and channel

class SearchCache {
  constructor() {
    this.cache = new Map()
    this.searchProgress = new Map() // Track ongoing searches
  }

  // Generate cache key
  getCacheKey(query, channels = []) {
    return JSON.stringify({ query, channels: channels.sort() })
  }

  // Get cached posts for a query
  get(query, channels = []) {
    const key = this.getCacheKey(query, channels)
    const cached = this.cache.get(key)

    if (!cached) return null

    // Cache expires after 1 minute (short TTL to ensure freshness)
    const cacheAge = Date.now() - cached.timestamp
    if (cacheAge > 60 * 1000) {
      this.cache.delete(key)
      return null
    }

    return {
      posts: cached.posts,
      complete: cached.complete,
      totalSearched: cached.totalSearched,
      age: cacheAge, // Return cache age for decision making
      fresh: cacheAge < 30 * 1000, // Consider fresh if less than 30 seconds
    }
  }

  // Add posts to cache (incremental)
  add(query, channels, posts, complete = false, totalSearched = 0) {
    const key = this.getCacheKey(query, channels)
    const existing = this.cache.get(key)

    if (existing) {
      // Merge with existing posts (avoid duplicates)
      const existingIds = new Set(existing.posts.map((p) => `${p.channel}-${p.id}`))
      const newPosts = posts.filter((p) => !existingIds.has(`${p.channel}-${p.id}`))

      this.cache.set(key, {
        posts: [...existing.posts, ...newPosts],
        complete: complete || existing.complete,
        totalSearched: Math.max(totalSearched, existing.totalSearched),
        timestamp: Date.now(),
      })
    } else {
      this.cache.set(key, {
        posts: [...posts],
        complete,
        totalSearched,
        timestamp: Date.now(),
      })
    }
  }

  // Mark search as in progress
  setSearchProgress(query, channels, inProgress) {
    const key = this.getCacheKey(query, channels)
    if (inProgress) {
      this.searchProgress.set(key, Date.now())
    } else {
      this.searchProgress.delete(key)
    }
  }

  // Check if search is in progress
  isSearchInProgress(query, channels) {
    const key = this.getCacheKey(query, channels)
    const startTime = this.searchProgress.get(key)

    if (!startTime) return false

    // Consider search abandoned after 2 minutes
    if (Date.now() - startTime > 2 * 60 * 1000) {
      this.searchProgress.delete(key)
      return false
    }

    return true
  }

  // Clear cache
  clear() {
    this.cache.clear()
    this.searchProgress.clear()
  }
}

// Export singleton instance
export const searchCache = new SearchCache()

// API endpoint to get cached results
export async function GET({ url }) {
  const query = url.searchParams.get('q') || ''
  const channelsParam = url.searchParams.get('channels') || ''
  const channels = channelsParam ? channelsParam.split(',').filter(Boolean) : []

  if (!query) {
    return new Response(JSON.stringify({ error: 'Query parameter required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const cached = searchCache.get(query, channels)

  if (cached) {
    return new Response(
      JSON.stringify({
        cached: true,
        posts: cached.posts,
        complete: cached.complete,
        totalSearched: cached.totalSearched,
        age: cached.age,
        fresh: cached.fresh,
        shouldRefresh: !cached.fresh, // Suggest refresh if not fresh
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    )
  }

  return new Response(
    JSON.stringify({
      cached: false,
      posts: [],
      complete: false,
      totalSearched: 0,
      shouldRefresh: true,
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  )
}
