import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { Lightbulb, ArrowUp } from 'lucide-react';
import { format } from 'date-fns';
import { FormSelect } from '../../components/common/CustomSelect';

const FeatureRequests = () => {
    const [features, setFeatures] = useState([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [page, setPage] = useState(1);

    useEffect(() => {
        const fetchFeatures = async () => {
            setLoading(true);
            try {
                const res = await api.get(`/admin/support/features?page=${page}&limit=15`);
                setFeatures(res.data.features);
                setTotal(res.data.total);
            } catch (e) {
                toast.error('Failure parsing feature payloads');
            } finally {
                setLoading(false);
            }
        };
        fetchFeatures();
    }, [page]);

    const handleStatusUpdate = async (id, newStatus) => {
       try {
           await api.put(`/admin/support/features/${id}`, { status: newStatus });
           toast.success('Feature Roadmap securely overridden');
           setFeatures(fs => fs.map(f => f.id === id ? { ...f, status: newStatus } : f));
       } catch (e) {
           toast.error('Mutation failure');
       }
    };

    return (
        <div className="space-y-6 animate-in fade-in">
           <div className="flex flex-col sm:flex-row justify-between items-center gap-4">
              <h1 className="text-2xl font-black text-foreground flex items-center gap-3"><Lightbulb className="text-purple-500" /> Feature Requests</h1>
           </div>

           <div className="rounded-xl border border-border bg-surface overflow-hidden">
               {/* Mobile Feature Request Cards */}
               <div className="md:hidden divide-y divide-border">
                  {loading ? (
                     <div className="p-6 text-center text-muted-foreground text-sm">Loading feature requests...</div>
                  ) : features.length === 0 ? (
                     <div className="p-6 text-center text-muted-foreground text-sm">No feature requests submitted yet.</div>
                  ) : features.map(f => (
                     <div key={f.id} className="p-4 space-y-3 text-xs">
                        <div className="flex items-start gap-3">
                           <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-purple-500/10 text-purple-500 rounded-lg font-black font-mono shrink-0">
                              <ArrowUp size={14} /> {f.votes}
                           </div>
                           <div className="min-w-0 flex-1">
                              <div className="font-bold text-sm text-foreground break-words">{f.description}</div>
                              <div className="text-[11px] text-muted-foreground font-bold mt-1 uppercase tracking-widest">{f.category}</div>
                           </div>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-border/60">
                           <div className="min-w-0">
                              {f.user ? (
                                <>
                                   <span className="font-bold text-foreground">{f.user.name}</span>{' '}
                                   <span className="text-muted-foreground truncate">({f.user.email})</span>
                                </>
                              ) : <span className="text-muted-foreground italic">System Idea</span>}
                           </div>
                           <FormSelect 
                              value={f.status}
                              onChange={e => handleStatusUpdate(f.id, e.target.value)}
                              className={`w-full sm:w-auto text-xs px-3 py-2 min-h-[38px] rounded-lg border font-bold ${
                                 f.status === 'UNDER_REVIEW' ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' 
                                 : f.status === 'RELEASED' ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                                 : 'bg-purple-500/10 text-purple-500 border-purple-500/20'
                              }`}
                           >
                              <option value="UNDER_REVIEW">Under Review</option>
                              <option value="PLANNED">Planned</option>
                              <option value="DEVELOPMENT">In Development</option>
                              <option value="RELEASED">Released / Live</option>
                              <option value="DECLINED">Declined</option>
                           </FormSelect>
                        </div>
                     </div>
                  ))}
               </div>

               <div className="hidden md:block overflow-x-auto">
                 <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-surface-muted text-muted-foreground text-xs uppercase tracking-wider">
                       <tr>
                          <th className="px-6 py-3 font-semibold">Votes</th>
                          <th className="px-6 py-3 font-semibold">Feature Idea & Category</th>
                          <th className="px-6 py-3 font-semibold">Submitted By</th>
                          <th className="px-6 py-3 font-semibold text-right">Roadmap Status</th>
                       </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                        {loading ? (
                           <tr><td colSpan="4" className="p-8 text-center text-muted-foreground">Loading feature requests...</td></tr>
                        ) : features.length === 0 ? (
                           <tr><td colSpan="4" className="p-8 text-center text-muted-foreground">No feature requests submitted yet.</td></tr>
                        ) : features.map(f => (
                           <tr key={f.id} className="hover:bg-surface-muted/50 transition">
                               <td className="px-6 py-4">
                                  <div className="flex items-center gap-2 p-2 bg-purple-500/10 text-purple-500 rounded-lg max-w-min font-black font-mono">
                                     <ArrowUp size={16} /> {f.votes}
                                  </div>
                               </td>
                               <td className="px-6 py-4">
                                  <div className="font-bold max-w-sm truncate text-foreground">{f.description}</div>
                                  <div className="text-xs text-muted-foreground font-bold mt-0.5 uppercase tracking-widest">{f.category}</div>
                               </td>
                               <td className="px-6 py-4">
                                  {f.user ? (
                                    <>
                                       <div className="font-bold">{f.user.name}</div>
                                       <div className="text-xs text-muted-foreground mt-0.5">{f.user.email}</div>
                                    </>
                                  ) : <span className="text-muted-foreground italic">System Idea</span>}
                               </td>
                               <td className="px-6 py-4 text-right">
                                  <FormSelect 
                                     value={f.status}
                                     onChange={e => handleStatusUpdate(f.id, e.target.value)}
                                     className={`text-xs px-2 py-1 rounded-md border font-bold ${
                                        f.status === 'UNDER_REVIEW' ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' 
                                        : f.status === 'RELEASED' ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                                        : 'bg-surface bg-purple-500/10 text-purple-500 border-purple-500/20'
                                     }`}
                                  >
                                     <option value="UNDER_REVIEW">Under Review</option>
                                     <option value="PLANNED">Planned</option>
                                     <option value="DEVELOPMENT">In Development</option>
                                     <option value="RELEASED">Released / Live</option>
                                     <option value="DECLINED">Declined</option>
                                  </FormSelect>
                               </td>
                           </tr>
                        ))}
                    </tbody>
                 </table>
               </div>
               
               {!loading && total > 15 && (
                  <div className="px-4 sm:px-6 py-4 border-t border-border flex flex-col sm:flex-row gap-3 items-center justify-between">
                     <span className="text-xs text-muted-foreground">Showing {(page - 1) * 15 + 1} to {Math.min(page * 15, total)} of {total} features</span>
                     <div className="flex gap-2">
                        <button disabled={page === 1} onClick={() => setPage(p => p - 1)} className="px-3 py-1.5 min-h-[36px] rounded border border-border text-xs disabled:opacity-50 hover:bg-surface-muted">Previous</button>
                        <button disabled={page * 15 >= total} onClick={() => setPage(p => p + 1)} className="px-3 py-1.5 min-h-[36px] rounded border border-border text-xs disabled:opacity-50 hover:bg-surface-muted">Next</button>
                     </div>
                  </div>
               )}
           </div>
        </div>
    )
};

export default FeatureRequests;
