import { getEnv } from '../../lib/env'
import { fetchSingleChannel } from '../../lib/telegram'
import { setTagPostsCache } from './tag-posts-cache.json.js'

// Helper function to send SSE message with error handling
function sendSSE(controller, data) {
  try {
    const encoder = new TextEncoder()
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
    return true
  } catch (error) {
    if (error.code === 'ERR_INVALID_STATE') {
      return false
    }
    throw error
  }
}

export async function GET({ request, url }) {
  // Get target channels
  const channelsEnv = getEnv(import.meta.env, { request, url }, 'CHANNELS')
  const channels = channelsEnv
    ? channelsEnv.split(',').map((c) => c.trim()).filter(Boolean)
    : []
  const defaultChannel = getEnv(import.meta.env, { request, url }, 'CHANNEL')
  const targetChannels = channels.length > 0 ? channels : [defaultChannel]

  // Create a readable stream for SSE
  const stream = new ReadableStream({
    async start(controller) {
      let isClientConnected = true

      try {
        if (!sendSSE(controller, { type: 'start', channels: targetChannels })) {
          return
        }

        const allTags = new Set()
        const tagCounts = {}
        const tagPosts = {} // Store posts for each tag
        let totalPosts = 0

        // Fetch all channels in parallel
        const channelPromises = targetChannels.map(async (channel) => {
          const channelPosts = []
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

              // Process posts and extract tags
              const newTags = []
              for (const post of channelData.posts) {
                channelPosts.push(post)

                if (post.tags && Array.isArray(post.tags)) {
                  post.tags.forEach((tag) => {
                    const isNewTag = !allTags.has(tag)
                    allTags.add(tag)
                    tagCounts[tag] = (tagCounts[tag] || 0) + 1

                    // Store post for this tag
                    if (!tagPosts[tag]) {
                      tagPosts[tag] = []
                    }
                    tagPosts[tag].push(post)

                    // Track new tags for this batch
                    if (isNewTag) {
                      newTags.push(tag)
                    }
                  })
                }
              }

              consecutiveEmptyPages = 0

              // Send new tags immediately
              if (newTags.length > 0) {
                if (
                  !sendSSE(controller, {
                    type: 'new_tags',
                    tags: newTags,
                    tagCounts: Object.fromEntries(newTags.map((tag) => [tag, tagCounts[tag]])),
                  })
                ) {
                  isClientConnected = false
                  break
                }
              }

              // Send progress update
              if (page % 5 === 0) {
                if (
                  !sendSSE(controller, {
                    type: 'progress',
                    channel,
                    posts: channelPosts.length,
                    tags: allTags.size,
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

          return channelPosts.length
        })

        const results = await Promise.all(channelPromises)

        if (!isClientConnected) {
          console.log('Client disconnected, stopping tag collection')
          return
        }

        totalPosts = results.reduce((sum, count) => sum + count, 0)

        // Cache tag posts for quick access
        Object.keys(tagPosts).forEach((tag) => {
          setTagPostsCache(tag, tagPosts[tag])
        })

        // Send final results
        sendSSE(controller, {
          type: 'complete',
          tags: Array.from(allTags).sort(),
          tagCounts,
          totalPosts,
        })

        try {
          controller.close()
        } catch (e) {
          // Controller already closed, ignore
        }
      } catch (error) {
        console.error('Stream error:', error)
        try {
          sendSSE(controller, { type: 'error', message: error.message })
          controller.close()
        } catch (e) {
          // Controller already closed, ignore
        }
      }
    },
    cancel() {
      console.log('Tags stream cancelled by client')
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
