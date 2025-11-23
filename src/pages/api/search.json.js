import { getChannelInfo } from '../../lib/telegram'

export async function GET({ request, url }) {
  const q = url.searchParams.get('q') || ''
  const channelParam = url.searchParams.get('channel') || ''

  if (!q) {
    return new Response(JSON.stringify({ error: 'Query parameter required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    const channel = await getChannelInfo(
      { request, url },
      {
        q,
        singleChannel: channelParam || undefined,
      }
    )

    return new Response(
      JSON.stringify({
        posts: channel.posts || [],
        totalSearched: channel.totalSearched || 0,
        totalMatched: channel.totalMatched || 0,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('Search API error:', error)
    return new Response(JSON.stringify({ error: 'Search failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}
