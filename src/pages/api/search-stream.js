import { getEnv } from '../../lib/env'
import { fetchSingleChannel, filterAndHighlightPosts } from '../../lib/telegram'
import { searchCache } from './search-cache.js'

// Helper function to send SSE message with error handling
function sendSSE(controller, data) {
  try {
    const encoder = new TextEncoder()
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
    return true
  } catch (error) {
    // Controller is closed, client disconnected
    if (error.code === 'ERR_INVALID_STATE') {
      return false
    }
    throw error
  }
}

export async function GET({ request, url }) {
  const q = url.searchParams.get('q') || ''
  const channelParam = url.searchParams.get('channel') || ''

  if (!q) {
    return new Response('Query parameter required', { status: 400 })
  }

  // Get target channels
  const channelsEnv = getEnv(import.meta.env, { request, url }, 'CHANNELS')
  const channels = channelsEnv
    ? channelsEnv.split(',').map((c) => c.trim()).filter(Boolean)
    : []
  const defaultChannel = getEnv(import.meta.env, { request, url }, 'CHANNEL')
  const targetChannels = channelParam
    ? [channelParam]
    : channels.length > 0
    ? channels
    : [defaultChannel]

  // Create a readable stream for SSE
  const stream = new ReadableStream({
    async start(controller) {
      let isClientConnected = true

      try {
        if (!sendSSE(controller, { type: 'start', channels: targetChannels })) {
          return
        }

        // Mark search as in progress
        searchCache.setSearchProgress(q, targetChannels, true)

        const allPosts = []
        let totalSearched = 0

        // Search all channels in parallel
        const channelSearchPromises = targetChannels.map(async (channel) => {
          const channelPosts = []
          const matchedPosts = []
          let currentBefore = ''
          let consecutiveEmptyPages = 0
          let page = 0

          while (isClientConnected) {
            page++
            try {
              const channelData = await fetchSingleChannel(
                { request, url },
                channel,
                { before: currentBefore }
              )

              if (!channelData || !channelData.posts || channelData.posts.length === 0) {
                consecutiveEmptyPages++
                if (consecutiveEmptyPages >= 2) {
                  break
                }
                continue
              }

              // Check for matches
              for (const post of channelData.posts) {
                channelPosts.push(post)

                const searchTerm = q.toLowerCase().trim()
                const isTagSearch = searchTerm.startsWith('#')

                let isMatch = false
                if (isTagSearch) {
                  const tagName = searchTerm.substring(1)
                  isMatch = post.tags && post.tags.some((tag) => tag.toLowerCase() === tagName)
                } else {
                  const titleMatch = post.title?.toLowerCase().includes(searchTerm)
                  const textMatch = post.text?.toLowerCase().includes(searchTerm)
                  isMatch = titleMatch || textMatch
                }

                if (isMatch) {
                  matchedPosts.push(post)

                  // Add to cache immediately
                  searchCache.add(q, targetChannels, [post], false, totalSearched)

                  // Send matched post immediately
                  if (
                    !sendSSE(controller, {
                      type: 'match',
                      post,
                      channel,
                      totalMatched: matchedPosts.length,
                    })
                  ) {
                    isClientConnected = false
                    break
                  }
                }
              }

              if (!isClientConnected) break

              consecutiveEmptyPages = 0

              // Send progress update
              if (page % 5 === 0) {
                if (
                  !sendSSE(controller, {
                    type: 'progress',
                    channel,
                    searched: channelPosts.length,
                    matched: matchedPosts.length,
                  })
                ) {
                  isClientConnected = false
                  break
                }
              }

              const lastPost = channelData.posts[channelData.posts.length - 1]
              if (lastPost && lastPost.id && lastPost.id !== currentBefore) {
                currentBefore = lastPost.id
              } else {
                break
              }

              await new Promise((resolve) => setTimeout(resolve, 30))
            } catch (error) {
              console.error(`Error fetching page ${page} for channel ${channel}:`, error)
              break
            }
          }

          return { channelPosts, matchedPosts }
        })

        const results = await Promise.all(channelSearchPromises)

        if (!isClientConnected) {
          console.log('Client disconnected, stopping search')
          return
        }

        // Aggregate results
        for (const result of results) {
          totalSearched += result.channelPosts.length
          allPosts.push(...result.matchedPosts)
        }

        // Mark cache as complete
        searchCache.add(q, targetChannels, [], true, totalSearched)
        searchCache.setSearchProgress(q, targetChannels, false)

        // Send completion
        sendSSE(controller, {
          type: 'complete',
          totalSearched,
          totalMatched: allPosts.length,
        })

        try {
          controller.close()
        } catch (e) {
          // Controller already closed, ignore
        }
      } catch (error) {
        console.error('Stream error:', error)
        searchCache.setSearchProgress(q, targetChannels, false)
        try {
          sendSSE(controller, { type: 'error', message: error.message })
          controller.close()
        } catch (e) {
          // Controller already closed, ignore
        }
      }
    },
    cancel() {
      console.log('Stream cancelled by client')
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
