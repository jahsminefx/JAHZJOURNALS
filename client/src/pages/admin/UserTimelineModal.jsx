import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { X, Activity, ShieldCheck, Ticket, StickyNote, Mail } from 'lucide-react';
import { format } from 'date-fns';

const UserTimelineModal = ({ user, onClose }) => {
    const [timeline, setTimeline] = useState(null);
    const [loading, setLoading] = useState(true);
    const [newNote, setNewNote] = useState('');

    useEffect(() => {
        if (!user) return;
        const fetchTimeline = async () => {
            try {
                const res = await api.get(`/admin/support/timeline?email=${user.email}`);
                setTimeline(res.data);
            } catch (e) {
                toast.error('Failed querying Timeline schemas');
            } finally {
                setLoading(false);
            }
        };
        fetchTimeline();
    }, [user]);

    useEffect(() => {
        if (!user) return;
        window.dispatchEvent(new CustomEvent('jahz-modal-visibility', { detail: { open: true, modal: 'user-timeline' } }));
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                onClose?.();
            }
        };
        window.addEventListener('keydown', handleKeyDown);

        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = prevOverflow;
            window.dispatchEvent(new CustomEvent('jahz-modal-visibility', { detail: { open: false, modal: 'user-timeline' } }));
        };
    }, [user, onClose]);

    const handleInjectNote = async () => {
        if (!newNote.trim()) return;
        try {
            const res = await api.post('/admin/support/notes', { userId: user.id, content: newNote });
            setTimeline(t => ({ ...t, internalNotes: [res.data, ...(t.internalNotes || [])] }));
            setNewNote('');
            toast.success('Internal Trace appended securely.');
        } catch (e) {
            toast.error('Append isolation failed');
        }
    };

    if (!user) return null;

    return (
        <div
            className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-timeline-title"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose?.();
            }}
        >
            <div className="bg-surface border border-border w-full max-w-4xl rounded-2xl shadow-2xl flex flex-col max-h-[90dvh] overflow-hidden animate-in fade-in zoom-in-95">
                
                {/* Header */}
                <div className="flex items-center justify-between p-4 sm:p-6 border-b border-border bg-emerald-500/5 shrink-0">
                    <div className="flex items-center gap-4 min-w-0">
                        <div className="p-3 bg-emerald-500/20 text-emerald-500 rounded-xl shrink-0">
                            <Activity size={24} />
                        </div>
                        <div className="min-w-0">
                            <h2 id="user-timeline-title" className="text-base sm:text-xl font-black tracking-wide text-foreground break-words">{user.name} • User Profile &amp; History</h2>
                            <p className="text-xs sm:text-sm font-mono text-muted-foreground mt-1 break-all">{user.email}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close modal"
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 text-muted-foreground hover:bg-surface-muted hover:text-foreground rounded-full transition shrink-0"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Body Content */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
                    {loading ? (
                        <div className="flex items-center justify-center py-20 text-emerald-500 animate-pulse font-bold tracking-widest uppercase text-sm">
                            Loading User History...
                        </div>
                    ) : !timeline ? (
                         <div className="text-center py-20 text-muted-foreground font-bold">Could not load user profile.</div>
                    ) : (
                        <div className="grid md:grid-cols-2 gap-8">
                            {/* Column 1: Tickets & Subscriptions */}
                            <div className="space-y-6">
                                <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2"><Ticket size={16}/> Support Tickets</h3>
                                {timeline.supportTickets?.length === 0 ? (
                                    <div className="text-xs text-muted-foreground italic border border-dashed border-border p-4 rounded-xl">No support tickets submitted by this user.</div>
                                ) : (
                                    <div className="space-y-3">
                                        {timeline.supportTickets?.map(t => (
                                            <div key={t.id} className="p-3 rounded-lg border border-border bg-surface-muted/30">
                                                <div className="flex justify-between items-start">
                                                    <span className={`text-[10px] px-2 py-0.5 rounded font-black uppercase ${t.status === 'RESOLVED' ? 'bg-emerald-500/10 text-emerald-500' : 'bg-amber-500/10 text-amber-500'}`}>{t.status}</span>
                                                    <span className="text-[10px] text-muted-foreground font-mono">{format(new Date(t.createdAt), 'dd MMM yyyy')}</span>
                                                </div>
                                                <p className="text-sm font-bold text-foreground mt-2">{t.subject}</p>
                                                {t.rating && <p className="text-xs text-yellow-500 mt-1">Satisfaction: {t.rating} ★</p>}
                                            </div>
                                        ))}
                                    </div>
                                )}

                                <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground flex justify-between items-center mt-8 border-t border-border pt-6"><ShieldCheck size={16} className="text-emerald-500"/> Subscription History</h3>
                                <div className="space-y-2">
                                    {timeline.subscriptionHistories?.length === 0 ? (
                                        <div className="text-xs text-muted-foreground italic">No past plan changes.</div>
                                    ) : timeline.subscriptionHistories?.map(h => (
                                        <div key={h.id} className="flex justify-between items-center text-xs p-2 bg-surface rounded-lg border border-border">
                                            <span className="font-bold text-emerald-500">{h.newPlan}</span>
                                            <span className="text-muted-foreground font-mono">{format(new Date(h.createdAt), 'dd MMM yyyy')}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                            
                            {/* Column 2: Internal Notes */}
                            <div className="space-y-6">
                                <h3 className="text-xs font-black uppercase tracking-widest text-emerald-500 flex items-center gap-2">
                                    <StickyNote size={16}/> Internal Admin Notes (Private)
                                </h3>

                                <div className="flex flex-col sm:flex-row gap-2">
                                    <input 
                                       value={newNote} onChange={e => setNewNote(e.target.value)}
                                       className="flex-1 bg-surface-muted border border-border px-3 py-2 min-h-[44px] text-sm rounded-lg outline-none focus:border-emerald-500" 
                                       placeholder="Add an internal note about this user..." 
                                    />
                                    <button type="button" onClick={handleInjectNote} className="w-full sm:w-auto px-4 py-2 min-h-[44px] bg-emerald-500/10 text-emerald-500 font-bold text-xs uppercase tracking-wide rounded-lg hover:bg-emerald-500/20 shrink-0">Add Note</button>
                                </div>

                                <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2">
                                    {timeline.internalNotes?.length === 0 ? (
                                        <div className="text-xs text-muted-foreground italic text-center p-8">No internal notes added yet.</div>
                                    ) : timeline.internalNotes?.map(note => (
                                        <div key={note.id} className="p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5 relative">
                                            <div className="flex justify-between items-center mb-2">
                                                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-500">Admin Note</span>
                                                <span className="text-[10px] text-muted-foreground font-mono">{format(new Date(note.createdAt), 'dd MMM HH:mm')}</span>
                                            </div>
                                            <p className="text-sm font-semibold text-foreground/90 whitespace-pre-wrap leading-relaxed">{note.content}</p>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default UserTimelineModal;
