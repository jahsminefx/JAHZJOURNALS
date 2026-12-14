import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { X, Calendar, Activity, Info, Clock, AlertTriangle } from 'lucide-react';
import { format } from 'date-fns';
import { FormSelect } from '../common/CustomSelect';

const SubscriptionDetailModal = ({ subscriptionId, onClose, onMutate }) => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState(false);

  // Edit Forms
  const [editPlan, setEditPlan] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [editSource, setEditSource] = useState('');
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [editAutoRenew, setEditAutoRenew] = useState('');
  const [editReason, setEditReason] = useState('');

  const fetchDetail = async () => {
    try {
      setLoading(true);
      const res = await api.get(`/admin/subscriptions/${subscriptionId}`);
      setData(res.data);
      
      const sub = res.data.subscription;
      const initialPlan = sub.plan === 'MENTOR'
        ? (sub.user?.mentorTier === 'MEGA' || sub.user?.mentorTier === 'MEGA_ACADEMY' ? 'MENTOR_MEGA'
          : sub.user?.mentorTier === 'GROWTH' || sub.user?.mentorTier === 'GROWTH_COMMUNITY' ? 'MENTOR_GROWTH'
          : 'MENTOR_PRIVATE_COHORT')
        : sub.plan;
      setEditPlan(initialPlan);
      setEditStatus(sub.status);
      setEditSource(sub.source);
      setEditAutoRenew((sub.autoRenew || false).toString());
      setEditExpiresAt(sub.expiresAt ? new Date(sub.expiresAt).toISOString().split('T')[0] : '');
    } catch (e) {
      toast.error('Failed to load subscription details.');
      onClose();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (subscriptionId) fetchDetail();
  }, [subscriptionId]);

  const handlePlanSelect = (newPlan) => {
    setEditPlan(newPlan);
    // If switching plans and source was PROMOTION, default source to ADMIN to prevent accidental promo auto-expiry
    if (editSource === 'PROMOTION') {
      setEditSource('ADMIN');
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editReason || editReason.trim().length < 3) {
      return toast.error('Please enter a brief note explaining this change (at least 3 characters).');
    }

    try {
      setMutating(true);
      let planToSend = editPlan;
      let mentorTierToSend = null;
      if (editPlan.startsWith('MENTOR_')) {
        planToSend = 'MENTOR';
        mentorTierToSend = editPlan === 'MENTOR_MEGA' ? 'MEGA'
          : editPlan === 'MENTOR_GROWTH' ? 'GROWTH'
          : 'PRIVATE_COHORT';
      }
      const payload = {
        plan: planToSend,
        mentorTier: mentorTierToSend,
        status: editStatus,
        source: editSource || 'ADMIN',
        autoRenew: editAutoRenew === 'true',
        expiresAt: editExpiresAt ? new Date(editExpiresAt).toISOString() : null,
        reason: editReason.trim()
      };

      await api.put(`/admin/subscriptions/${subscriptionId}`, payload);
      toast.success('Subscription updated successfully!');
      
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jahzjournal:data-changed', {
          detail: { timestamp: Date.now() }
        }));
      }

      if (typeof onMutate === 'function') {
        onMutate();
      }
      
      fetchDetail(); // refresh historical state inside modal directly
      setEditReason(''); // reset reason input
    } catch(err) {
      toast.error(err.response?.data?.message || 'Failed to update subscription. Please try again.');
    } finally {
      setMutating(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
         <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-500 border-r-transparent"></div>
      </div>
    );
  }

  const { subscription, history, payments = [] } = data;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6 backdrop-blur-sm">
      <div className="relative flex max-h-[90vh] w-full max-w-5xl flex-col rounded-2xl bg-surface shadow-2xl text-foreground overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border p-4 sm:p-6 font-bold">
          <div className="flex items-center gap-3 min-w-0">
             <div className="h-10 w-10 bg-emerald-500/10 text-emerald-500 flex items-center justify-center rounded-lg shrink-0">
                <Activity size={20} />
             </div>
             <div className="min-w-0">
                <h2 className="text-base sm:text-xl leading-none tracking-tight">Manage User Subscription</h2>
                <p className="text-xs text-muted-foreground mt-1 tracking-wide font-medium break-all">{subscription.user?.name} • {subscription.user?.email}</p>
             </div>
          </div>
          <button onClick={onClose} className="p-2 text-muted-foreground hover:bg-surface-muted rounded-full shrink-0">
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-2">
          
          {/* EDIT FORM */}
          <div className="p-4 sm:p-6 border-b lg:border-b-0 lg:border-r border-border">
            <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground mb-4">Edit Subscription Details</h3>
            <form onSubmit={handleUpdate} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                 <div className="space-y-1.5">
                   <label className="text-xs font-semibold text-muted-foreground">Subscription Plan</label>
                   <FormSelect value={editPlan} onChange={e => handlePlanSelect(e.target.value)} className="w-full bg-surface-muted border border-border px-3 py-2 rounded-lg text-sm focus:border-emerald-500 outline-none font-bold">
                     <optgroup label="Trader Tiers">
                       <option value="FREE">Free</option>
                       <option value="STARTER">Starter</option>
                       <option value="PRO">Pro</option>
                       <option value="STARTER_SYNC">Starter Sync</option>
                       <option value="PRO_SYNC">Pro Sync</option>
                     </optgroup>
                     <optgroup label="Mentor Tiers">
                       <option value="MENTOR_PRIVATE_COHORT">Private Cohort (80 Max)</option>
                       <option value="MENTOR_GROWTH">Growth Community (200 Max)</option>
                       <option value="MENTOR_MEGA">Mega Academy (1,000 Max)</option>
                     </optgroup>
                   </FormSelect>
                 </div>
                 <div className="space-y-1.5">
                   <label className="text-xs font-semibold text-muted-foreground">Subscription Status</label>
                   <FormSelect value={editStatus} onChange={e => setEditStatus(e.target.value)} className="w-full bg-surface-muted border border-border px-3 py-2 rounded-lg text-sm focus:border-emerald-500 outline-none">
                     <option value="ACTIVE">Active</option>
                     <option value="EXPIRED">Expired</option>
                     <option value="SUSPENDED">Suspended</option>
                     <option value="CANCELLED">Cancelled</option>
                   </FormSelect>
                 </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                 <div className="space-y-1.5">
                   <label className="text-xs font-semibold text-muted-foreground">Source</label>
                   <FormSelect value={editSource} onChange={e => setEditSource(e.target.value)} className="w-full bg-surface-muted border border-border px-3 py-2 rounded-lg text-sm focus:border-emerald-500 outline-none">
                     <option value="ADMIN">Admin Manual Grant</option>
                     <option value="PAYMENT">Paid Payment (Paystack)</option>
                     <option value="PROMOTION">Promotional Grant / Discount</option>
                     <option value="REFERRAL">Referral Bonus</option>
                   </FormSelect>
                 </div>
                 <div className="space-y-1.5">
                   <label className="text-xs font-semibold text-muted-foreground">Expiration Date (Optional)</label>
                   <input type="date" value={editExpiresAt} onChange={e => setEditExpiresAt(e.target.value)} className="w-full bg-surface-muted border border-border px-3 py-2 rounded-lg text-sm focus:border-emerald-500 outline-none" />
                 </div>
              </div>

              <div className="grid grid-cols-1 gap-4">
                 <div className="space-y-1.5 flex flex-col justify-center">
                   <label className="text-xs font-semibold text-muted-foreground">Auto-Renewal</label>
                   <FormSelect value={editAutoRenew} onChange={e => setEditAutoRenew(e.target.value)} className="w-full bg-surface-muted border border-border px-3 py-2 rounded-lg text-sm focus:border-emerald-500 outline-none">
                     <option value="true">Enabled (Auto-renews at end of billing period)</option>
                     <option value="false">Disabled (Expires at end date)</option>
                   </FormSelect>
                 </div>
              </div>

              {subscription.paymentReference && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground font-semibold">Latest Payment Reference:</span>
                  <span className="font-mono font-bold text-emerald-500 dark:text-emerald-400 break-all">{subscription.paymentReference}</span>
                </div>
              )}

              {/* Justification barrier to prevent accidental admin damage */}
              <div className="space-y-1.5 pt-4 border-t border-border mt-6">
                <label className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
                   <AlertTriangle size={14} /> Reason for Change (Audit Note)
                </label>
                <textarea 
                  value={editReason} 
                  onChange={e => setEditReason(e.target.value)} 
                  placeholder="e.g. Upgraded user to Pro per customer support ticket or plan change..." 
                  className="w-full bg-surface-muted border border-amber-500/30 px-3 py-2 rounded-lg text-sm focus:border-amber-500 outline-none min-h-[60px]"
                ></textarea>
              </div>

              <button type="submit" disabled={mutating} className="w-full bg-emerald-500 text-gray-950 font-bold py-3 mt-4 rounded-lg tracking-wide hover:bg-emerald-400 transition disabled:opacity-50">
                {mutating ? 'Saving Changes...' : 'Save Subscription Changes'}
              </button>
            </form>
          </div>

          {/* HISTORY & PAYMENTS ZONE */}
          <div className="p-4 sm:p-6 bg-surface-muted/30 space-y-6">
            {/* Paystack Receipts */}
            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground mb-3 flex items-center justify-between">
                <span className="flex items-center gap-2"><Info size={16} /> Paystack Receipts & Attempts</span>
                <span className="text-[11px] font-normal lowercase">{payments.length} recorded</span>
              </h3>
              {payments.length === 0 ? (
                <div className="text-center py-4 text-muted-foreground text-xs border border-dashed border-border rounded-xl">
                  No Paystack transactions recorded for this user.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {payments.map((pmt) => {
                    const st = (pmt.status || '').toUpperCase();
                    return (
                      <div key={pmt.id} className="flex items-center justify-between p-2.5 rounded-lg border border-border bg-surface text-xs">
                        <div>
                          <div className="font-mono font-bold text-foreground">{pmt.reference}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {format(new Date(pmt.paidAt || pmt.createdAt), 'MMM dd, yyyy HH:mm')}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-bold text-foreground">
                            {pmt.currency === 'USD' ? `$${Number(pmt.amount).toLocaleString()}` : `₦${Number(pmt.amount).toLocaleString()}`}
                          </div>
                          <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            st === 'SUCCESS'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : st === 'PENDING'
                              ? 'bg-amber-500/15 text-amber-400'
                              : 'bg-slate-500/15 text-slate-400'
                          }`}>
                            {st}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground mb-4 flex items-center gap-2">
                <Clock size={16} /> Subscription History & Activity Log
              </h3>
              
              {history.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm border border-dashed border-border rounded-xl">No past subscription changes found for this user.</div>
              ) : (
                <div className="space-y-4">
                  {history.map(hs => (
                    <div key={hs.id} className="relative pl-6 border-l-2 border-emerald-500/20 pb-4 last:pb-0">
                      <div className="absolute -left-1.5 top-0 h-3 w-3 rounded-full bg-emerald-500/20 border border-emerald-500"></div>
                      <div className="text-xs text-muted-foreground mb-1">
                        {format(new Date(hs.createdAt), 'MMM dd, yyyy - HH:mm')} by <strong>{hs.changedBy}</strong>
                      </div>
                      <div className="bg-surface border border-border p-3 rounded-lg text-sm">
                        <div className="font-semibold text-foreground mb-1.5 flex items-center justify-between">
                           <span>Plan Change</span>
                           <span className="text-[10px] uppercase font-bold tracking-widest text-amber-500">{hs.source}</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                           <div className="flex border border-border rounded overflow-hidden">
                             <span className="bg-surface-muted px-2 py-1 text-muted-foreground w-12 text-center shrink-0">From</span>
                             <span className="px-2 py-1 bg-surface font-mono text-foreground flex-1 truncate">{hs.previousPlan || 'NONE'}</span>
                           </div>
                           <div className="flex border border-border rounded overflow-hidden">
                             <span className="bg-emerald-500/10 px-2 py-1 text-emerald-500 w-12 text-center font-bold border-r border-border shrink-0">To</span>
                             <span className="px-2 py-1 bg-surface font-mono text-foreground flex-1 font-bold truncate">{hs.newPlan}</span>
                           </div>
                        </div>
                        {hs.paymentReference && (
                          <div className="mt-2 text-[11px] font-mono text-emerald-400">
                            Ref: {hs.paymentReference}
                          </div>
                        )}
                        <div className="mt-1.5 text-xs leading-5">
                           <strong className="text-muted-foreground mr-1">Note:</strong> {hs.notes || hs.reason || 'No note recorded'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

        </div>
      </div>
    </div>
  );
};

export default SubscriptionDetailModal;
