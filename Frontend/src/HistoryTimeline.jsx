import React, { useEffect, useState } from 'react'
import { EXPLORER, STATUSES, explain, providerFor } from './contract.js'
import { loadProductHistory } from './productHistory.js'

function WalletLink({ address }) {
  return (
    <a
      href={`${EXPLORER}/address/${address}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      {address}
    </a>
  )
}

export default function ProductHistory ({ productId, wallet }) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState({ loading: true, progress: 0 })

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const provider = providerFor(wallet)

    setState({ loading: true, progress: 0 })

    const timer = setTimeout(() => {
      controller.abort()
      if (active) {
        setState({
          error: 'History loading timed out. Retry, or check the Amoy RPC in MetaMask.',
        })
      }
      provider.destroy()
    }, 120000)

    loadProductHistory(provider, productId, {
      signal: controller.signal,
      onProgress: progress => {
        if (active && !controller.signal.aborted) {
          setState({ loading: true, progress })
        }
      },
    })
      .then(result => {
        if (active && !controller.signal.aborted) {
          setState(result)
        }
      })
      .catch(error => {
        if (active && !controller.signal.aborted) {
          setState({ error: explain(error) })
        }
      })
      .finally(() => {
        clearTimeout(timer)
        provider.destroy()
      })

    return () => {
      active = false
      controller.abort()
      clearTimeout(timer)
      provider.destroy()
    }
  }, [wallet, productId, attempt])

  return (
    <section className="product-history" aria-labelledby="history-title">
      <div className="result-heading">
        <h3 id="history-title">Product History</h3>

        {!state.loading && (
          <button
            type="button"
            className="outline-button"
            onClick={() => setAttempt(value => value + 1)}
          >
            {state.error ? 'Retry history' : 'Refresh history'}
          </button>
        )}
      </div>

      <p className="field-help">
        Registration, custody transfers and status changes from on-chain events.
        Times shown in UTC. Reading history does not send a transaction.
      </p>

      {state.loading && (
        <p role="status">
          Loading history… {state.progress}% of block range scanned
        </p>
      )}

      {state.error && (
        <div className="notice error" role="alert">
          Product details are available, but history could not be loaded. {state.error}
        </div>
      )}

      {state.entries && (
        <>
          <p className="field-help">
            {state.entries.length} events · Oldest first · Checked through block{' '}
            {state.toBlock.toLocaleString()}
          </p>

          <ol className="history-timeline">
            {state.entries.map(entry => {
              const date = new Date(entry.timestamp * 1000).toISOString()
              const title =
                entry.name === 'ProductRegistered'
                  ? 'Product registered'
                  : entry.name === 'CustodyTransferred'
                    ? 'Custody transferred'
                    : 'Status updated'

              return (
                <li
                  className="history-event"
                  key={`${entry.transactionHash}:${entry.index}`}
                >
                  <h4>{title}</h4>
                  <time dateTime={date}>
                    {date.replace('T', ' ').replace('.000Z', ' UTC')}
                  </time>

                  <dl>
                    {entry.name === 'ProductRegistered' && (
                      <>
                        <dt>Producer</dt>
                        <dd><WalletLink address={entry.args.producer} /></dd>
                        <dt>Metadata reference</dt>
                        <dd>{entry.args.metadataURI}</dd>
                      </>
                    )}

                    {entry.name === 'CustodyTransferred' && (
                      <>
                        <dt>From</dt>
                        <dd><WalletLink address={entry.args.previousCustodian} /></dd>
                        <dt>To</dt>
                        <dd><WalletLink address={entry.args.newCustodian} /></dd>
                      </>
                    )}

                    {entry.name === 'ProductStatusUpdated' && (
                      <>
                        <dt>Status</dt>
                        <dd>
                          {STATUSES[Number(entry.args.oldStatus)]}
                          {' → '}
                          {STATUSES[Number(entry.args.newStatus)]}
                        </dd>
                        <dt>Updated by</dt>
                        <dd><WalletLink address={entry.args.updatedBy} /></dd>
                      </>
                    )}
                  </dl>

                  <a
                    className="history-receipt"
                    href={`${EXPLORER}/tx/${entry.transactionHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View transaction on PolygonScan ↗
                  </a>
                  <span className="field-help">
                    {' · Block '}{entry.blockNumber.toLocaleString()}
                  </span>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </section>
  )
}