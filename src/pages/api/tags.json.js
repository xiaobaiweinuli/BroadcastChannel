import { getAllTags, getChannelInfo } from '../../lib/telegram'

export async function GET({ request, url }) {
  try {
    const tags = await getAllTags({ request, url })
    const channel = await getChannelInfo({ request, url })

    // Count posts for each tag
    const tagCounts = {}
    channel.posts?.forEach((post) => {
      if (post.tags && Array.isArray(post.tags)) {
        post.tags.forEach((tag) => {
          tagCounts[tag] = (tagCounts[tag] || 0) + 1
        })
      }
    })

    return new Response(
      JSON.stringify({
        tags,
        tagCounts,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('Tags API error:', error)
    return new Response(JSON.stringify({ error: 'Failed to fetch tags' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}
