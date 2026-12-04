import { Interface, toBeHex, zeroPadValue } from 'ethers'
import { ABI, ADDRESS, CHAIN_ID, DEPLOYMENT_BLOCK } from './contract.js'

const events = new Interface(ABI)
const names = ['ProductRegistered', 'CustodyTransferred', 'ProductStatusUpdated']
const topics = names.map(name => events.getEvent(name).topicHash)

export async function loadProductHistory(provider, id, {
  signal,
  onProgress = () => {},
  fromBlock = DEPLOYMENT_BLOCK,
  pageSize = 10000,
  concurrency = 4,
} = {}) {
  const check = () => signal?.throwIfAborted()
  check()

  if ((await provider.getNetwork()).chainId !== CHAIN_ID) {
    throw new Error('Switch MetaMask to Polygon Amoy to load history.')
  }

  const toBlock = await provider.getBlockNumber()
  if (toBlock < fromBlock) {
    throw new Error('The RPC node is behind the contract deployment block. Try another Amoy RPC.')
  }

  const filter = {
    address: ADDRESS,
    topics: [topics, zeroPadValue(toBeHex(BigInt(id)), 32)],
  }

  if (!Number.isInteger(pageSize) || pageSize < 1 ||
      !Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error('Invalid history pagination settings.')
  }

  let cursor = fromBlock
  let scanned = 0
  let failed = false
  const logs = []

  async function readRange(start, end) {
    check()
    if (failed) return

    try {
      const page = await provider.getLogs({
        ...filter,
        fromBlock: start,
        toBlock: end,
      })

      check()
      if (failed) return

      logs.push(...page)
      scanned += end - start + 1
      onProgress(Math.round(scanned / (toBlock - fromBlock + 1) * 100))
    } catch (error) {
      check()

      const message = [
        error.message,
        error.shortMessage,
        error.info?.error?.message,
        error.error?.message,
      ].filter(Boolean).join(' ')

      // Some providers accept fewer blocks per request. Retry both halves.
      const rangeLimit = /block range|range.*(large|limit|exceed)|too many (results|blocks)|response size|query returned more|maximum.*blocks/i

      if (end > start && rangeLimit.test(message)) {
        const middle = Math.floor((start + end) / 2)
        await readRange(start, middle)
        await readRange(middle + 1, end)
        return
      }

      failed = true
      throw error
    }
  }

  async function worker() {
    while (cursor <= toBlock && !failed) {
      check()
      const start = cursor
      const end = Math.min(start + pageSize - 1, toBlock)
      cursor = end + 1
      await readRange(start, end)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, 4) }, worker))

  // A transaction can emit multiple events. Each has its own log index.
  const unique = [...new Map(
    logs.map(log => [`${log.transactionHash}:${log.index}`, log])
  ).values()].sort((a, b) =>
    a.blockNumber - b.blockNumber ||
    a.transactionIndex - b.transactionIndex ||
    a.index - b.index
  )

  const blocks = new Map()
  const entries = []

  for (const log of unique) {
    check()

    if (log.removed) {
      throw new Error('The chain changed while loading history. Please retry.')
    }

    const event = events.parseLog(log)
    if (!event || event.args.productId !== BigInt(id)) {
      throw new Error('Unexpected product event returned by the RPC.')
    }

    // Events in the same block share a timestamp.
    if (!blocks.has(log.blockHash)) {
      const block = await provider.getBlock(log.blockHash)
      check()
      if (!block) throw new Error('A history block is unavailable. Please retry.')
      blocks.set(log.blockHash, block)
    }

    const block = blocks.get(log.blockHash)
    entries.push({
      name: event.name,
      args: event.args,
      timestamp: block.timestamp,
      blockNumber: log.blockNumber,
      transactionHash: log.transactionHash,
      index: log.index,
    })
  }

  if (!entries.some(entry => entry.name === 'ProductRegistered')) {
    throw new Error('The RPC did not return this product’s registration event. Complete history could not be verified; try another Amoy RPC.')
  }

  check()
  return { entries, toBlock }
}