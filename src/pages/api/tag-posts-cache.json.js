// Simple in-memory cache for tag posts collected during tag scanning
const tagPostsCache = new Map()

export function setTagPostsCache(tag, posts) {
  tagPostsCache.set(tag, {
    posts,
    timestamp: Date.now(),
  })
}

export function getTagPostsCache(tag) {
  const cached = tagPostsCache.get(tag)
  if (!cached) return null

  // Cache expires after 5 minutes
  if (Date.now() - cached.timestamp > 5 * 60 * 1000) {
    tagPostsCache.delete(tag)
    return null
  }

  return cached.posts
}

export async function GET({ url }) {
  const tag = url.searchParams.get('tag')

  if (!tag) {
    return new Response(JSON.stringify({ error: 'Tag parameter required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const cachedPosts = getTagPostsCache(tag)

  if (cachedPosts) {
    return new Response(
      JSON.stringify({
        cached: true,
        posts: cachedPosts,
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
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  )
}
