import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api from '../utils/api';

const EMPTY_STATE = {
  socialLinks: [],
  socialByPlatform: {},
  featureVideos: {},
};

const BrandMediaContext = createContext({
  ...EMPTY_STATE,
  loading: false,
  refreshBrandMedia: async () => {},
});

export const BrandMediaProvider = ({ children }) => {
  const [media, setMedia] = useState(EMPTY_STATE);
  const [loading, setLoading] = useState(true);

  const refreshBrandMedia = useCallback(async () => {
    try {
      const { data } = await api.get('/public/brand-media');
      if (data && data.success) {
        setMedia({
          socialLinks: Array.isArray(data.socialLinks) ? data.socialLinks : [],
          socialByPlatform: data.socialByPlatform && typeof data.socialByPlatform === 'object' ? data.socialByPlatform : {},
          featureVideos: data.featureVideos && typeof data.featureVideos === 'object' ? data.featureVideos : {},
        });
      }
    } catch {
      // Fail gracefully without exposing UI errors on public pages
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshBrandMedia();
  }, [refreshBrandMedia]);

  return (
    <BrandMediaContext.Provider value={{ ...media, loading, refreshBrandMedia }}>
      {children}
    </BrandMediaContext.Provider>
  );
};

export const useBrandMedia = () => useContext(BrandMediaContext);

export default BrandMediaContext;
