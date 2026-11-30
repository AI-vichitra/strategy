'use client';

import { useBrandMemory } from '../../hooks/useBrandMemory';
import styles from './BrandMemoryPanel.module.css';

export default function BrandMemoryPanel({ brandId }: { brandId: string }) {
  const { items, loading, error, extracting, actingId, extract, approve, reject } = useBrandMemory(brandId);

  const pending = items.filter(item => item.status === 'pending');
  const approved = items.filter(item => item.status === 'approved');

  return (
    <div className={styles.panel}>
      <h4 className={styles.heading}>Brand Memory</h4>
      <p className={styles.description}>
        Durable, approved facts & preferences used across all tasks for this brand.
      </p>

      <button
        type="button"
        className={styles.extractBtn}
        onClick={extract}
        disabled={extracting}
      >
        {extracting ? 'Scanning chats…' : 'Extract from chats'}
      </button>

      {error && <div className={styles.error}>{error}</div>}

      {loading && items.length === 0 ? (
        <div className={styles.loading}>Loading…</div>
      ) : (
        <>
          <div className={styles.section}>
            <div className={styles.sectionTitle}>Pending Review</div>
            {pending.length === 0 ? (
              <p className={styles.empty}>No pending items. Run Extract to scan your chats.</p>
            ) : (
              <div className={styles.list}>
                {pending.map(item => (
                  <div key={item.id} className={styles.item}>
                    <div className={styles.itemText}>
                      <span className={styles.badge}>{item.category}</span>
                      {item.content}
                    </div>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.approveBtn}
                        onClick={() => approve(item.id)}
                        disabled={actingId === item.id}
                      >
                        {actingId === item.id ? '…' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        className={styles.rejectBtn}
                        onClick={() => reject(item.id)}
                        disabled={actingId === item.id}
                      >
                        {actingId === item.id ? '…' : 'Reject'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={styles.section}>
            <div className={styles.sectionTitle}>Approved</div>
            {approved.length === 0 ? (
              <p className={styles.empty}>No approved memory yet.</p>
            ) : (
              <div className={styles.list}>
                {approved.map(item => (
                  <div key={item.id} className={styles.item}>
                    <div className={styles.itemText}>
                      <span className={styles.badge}>{item.category}</span>
                      {item.content}
                    </div>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.revokeBtn}
                        onClick={() => reject(item.id)}
                        disabled={actingId === item.id}
                      >
                        {actingId === item.id ? '…' : 'Revoke'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
