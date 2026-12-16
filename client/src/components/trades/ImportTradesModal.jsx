import React, { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { Upload, X, FileSpreadsheet } from 'lucide-react';
import api from '../../utils/api';
import Button from '../Button';
import { FormSelect } from '../common/CustomSelect';

const ImportTradesModal = ({ defaultAccountId, isOpen, onClose, onImportSuccess }) => {
  const [file, setFile] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState(defaultAccountId || '');
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    if (isOpen && accounts.length === 0) {
      api.get('/accounts').then(({ data }) => {
        setAccounts(data);
        if (!accountId && data.length > 0) setAccountId(data[0].id);
      }).catch(console.error);
    }
  }, [isOpen, accounts.length, accountId]);

  useEffect(() => {
    if (!isOpen) return;
    window.dispatchEvent(new CustomEvent('jahz-modal-visibility', { detail: { open: true, modal: 'import-trades' } }));
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isUploading) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      window.dispatchEvent(new CustomEvent('jahz-modal-visibility', { detail: { open: false, modal: 'import-trades' } }));
    };
  }, [isOpen, isUploading, onClose]);

  if (!isOpen) return null;

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      const selectedFile = e.target.files[0];
      const ext = selectedFile.name.substring(selectedFile.name.lastIndexOf('.')).toLowerCase();
      if (ext !== '.csv' && ext !== '.txt' && ext !== '.html' && ext !== '.htm') {
        toast.error('Please select a valid CSV (.csv) or MetaTrader HTML (.html / .htm) file.');
        return;
      }
      setFile(selectedFile);
    }
  };

  const handleImport = async (e) => {
    e.preventDefault();
    if (!file) {
      toast.error('Please select a file to upload.');
      return;
    }
    if (!accountId) {
      toast.error('Please select a specific account before importing trades.');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('accountId', accountId);

    setIsUploading(true);
    try {
      const response = await api.post('/trades/import', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
      
      toast.success(response.data.message || 'Trades imported successfully.');
      setFile(null);
      if (onImportSuccess) onImportSuccess();
      onClose();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to import trades. Please check the file format.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-trades-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isUploading) onClose?.();
      }}
    >
      <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-2xl border border-border bg-surface shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 sm:px-6 py-4 bg-surface-muted/40 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileSpreadsheet className="text-emerald-500 shrink-0" size={20} />
            <h2 id="import-trades-title" className="text-lg font-bold text-foreground truncate">Import Trade History</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isUploading}
            aria-label="Close modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg p-2 text-muted hover:bg-surface-muted hover:text-foreground transition-colors shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleImport} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          <div>
            <label className="block text-xs font-bold text-muted mb-1.5 uppercase tracking-wider">
              Target Account
            </label>
            <FormSelect
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface-muted/60 px-3.5 py-2.5 text-sm text-foreground focus:border-emerald-500 focus:outline-none transition-colors"
              required
            >
              <option value="" disabled>Select an account...</option>
              {accounts.map(acc => (
                <option key={acc.id} value={acc.id}>{acc.name}</option>
              ))}
            </FormSelect>
          </div>

          <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-surface-muted/30 p-6 text-center transition-colors hover:border-emerald-500/50">
            <Upload size={32} className="mb-2.5 text-emerald-500" />
            <p className="mb-1 text-sm font-bold text-foreground">Upload CSV or MT HTML File</p>
            <p className="mb-4 text-xs text-muted">MT4/MT5 HTML Detailed Statements & CSV formats supported.</p>
            
            <label className="cursor-pointer rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-4 py-2 text-xs font-bold hover:bg-emerald-500/20 transition-all">
              Choose File
              <input 
                type="file" 
                accept=".csv,text/csv,text/plain,application/vnd.ms-excel,application/csv,.html,.htm,text/html" 
                className="hidden" 
                onChange={handleFileChange} 
              />
            </label>
            
            {file && (
              <p className="mt-3.5 text-xs font-bold text-emerald-400 max-w-full truncate px-4 bg-emerald-500/10 py-1.5 rounded-lg border border-emerald-500/20">
                Selected: {file.name}
              </p>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isUploading}
              className="min-h-[44px]"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isUploading || !file}
              className="min-h-[44px]"
            >
              {isUploading ? 'Importing...' : 'Start Import'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ImportTradesModal;
