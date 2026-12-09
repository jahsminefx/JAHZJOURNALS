import React from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Mail, Megaphone, Bell, Mailbox, FileText, BarChart2, Settings, MessageSquare, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../../context/useAuth';

// Tab Components
import ContactMessagesTab from './ContactMessagesTab';
import AnnouncementsTab from './AnnouncementsTab';
import NotificationCenterTab from './NotificationCenterTab';
import EmailCampaignsTab from './EmailCampaignsTab';
import TemplatesTab from './TemplatesTab';
import AnalyticsTab from './AnalyticsTab';
import SettingsTab from './SettingsTab';

const ALL_TABS = [
  { id: 'contact', label: 'Contact Messages', icon: Mail, roles: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'] },
  { id: 'announcements', label: 'Announcements', icon: Megaphone, roles: ['SUPER_ADMIN', 'ADMIN'] },
  { id: 'notifications', label: 'Notification Center', icon: Bell, roles: ['SUPER_ADMIN', 'ADMIN'] },
  { id: 'emails', label: 'Email Campaigns', icon: Mailbox, roles: ['SUPER_ADMIN', 'ADMIN'] },
  { id: 'templates', label: 'Templates', icon: FileText, roles: ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'] },
  { id: 'analytics', label: 'Analytics', icon: BarChart2, roles: ['SUPER_ADMIN', 'ADMIN'] },
  { id: 'settings', label: 'Settings', icon: Settings, roles: ['SUPER_ADMIN', 'ADMIN'] },
];

const CommunicationsHub = () => {
  const { tab } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = user?.role || 'SUPPORT';

  const tabs = ALL_TABS.filter((t) => t.roles.includes(role));
  const requestedTab = tab || 'contact';
  const isTabAllowed = tabs.some((t) => t.id === requestedTab);
  const activeTab = isTabAllowed ? requestedTab : (tabs[0]?.id || 'contact');

  const handleTabChange = (tabId) => {
    navigate(`/admin/communications/${tabId}`);
  };

  const renderTabContent = () => {
    if (!isTabAllowed && tab) {
      return (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-foreground flex items-center gap-3">
          <ShieldAlert className="text-amber-600 dark:text-amber-400 shrink-0" size={20} />
          <div>
            <p className="font-bold">Section Restricted</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Your current role ({role}) does not have permission to access this communications section.
            </p>
          </div>
        </div>
      );
    }

    switch (activeTab) {
      case 'contact':
        return <ContactMessagesTab />;
      case 'announcements':
        return <AnnouncementsTab />;
      case 'notifications':
        return <NotificationCenterTab />;
      case 'emails':
        return <EmailCampaignsTab />;
      case 'templates':
        return <TemplatesTab />;
      case 'analytics':
        return <AnalyticsTab />;
      case 'settings':
        return <SettingsTab />;
      default:
        return <ContactMessagesTab />;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground flex items-center gap-2.5">
            <MessageSquare className="text-indigo-500 shrink-0" size={24} />
            <span className="truncate">Communications Hub</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Role-scoped center for support threads, notifications, announcements, and email campaigns.
          </p>
        </div>
      </div>

      <div className="flex gap-1.5 sm:gap-2 p-1.5 bg-surface-muted/60 rounded-xl border border-border overflow-x-auto no-scrollbar">
        {tabs.map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => handleTabChange(t.id)}
              className={`flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded-lg text-xs font-bold transition whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/20'
                  : 'text-muted-foreground hover:text-foreground hover:bg-surface'
              }`}
            >
              <Icon size={15} />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-[500px]">{renderTabContent()}</div>
    </div>
  );
};

export default CommunicationsHub;
