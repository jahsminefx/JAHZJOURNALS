/**
 * Broker Profiles Management Service for JAHZJOURNALS Risk Calculator V3
 * Manages trader-facing broker profiles with custom instrument contract sizes,
 * lot steps, min/max lot sizes, commissions, spreads, and slippage assumptions.
 */

export const BROKER_PROFILES_STORAGE_KEY = 'jahzjournals-broker-profiles-v3';
export const LEGACY_BROKER_PROFILES_STORAGE_KEY = 'jahz_risk_calc_profiles_v1';
const STORAGE_KEY = BROKER_PROFILES_STORAGE_KEY;

const memoryStorage = {};

const isLocalStorageAvailable = () => {
  try {
    if (typeof localStorage === 'undefined') return false;
    const testKey = '__jahz_test_storage__';
    localStorage.setItem(testKey, '1');
    localStorage.removeItem(testKey);
    return true;
  } catch {
    return false;
  }
};

const storage = {
  getItem: (key) => {
    if (isLocalStorageAvailable()) {
      return localStorage.getItem(key);
    }
    return memoryStorage[key] || null;
  },
  setItem: (key, val) => {
    if (isLocalStorageAvailable()) {
      localStorage.setItem(key, val);
    }
    memoryStorage[key] = String(val);
  },
};

export const DEFAULT_BROKER_PROFILE = {
  id: 'default_standard_profile',
  name: 'Standard Broker Profile',
  accountCurrency: 'USD',
  commissionPerLot: 0,
  commissionType: 'ROUND_TRIP',
  defaultSpreadPips: 0,
  defaultSlippagePips: 0,
  instrumentOverrides: {},
};

/**
 * Normalizes a list of broker profiles, filtering invalid items and ensuring
 * DEFAULT_BROKER_PROFILE is present.
 */
export const normalizeBrokerProfiles = (profiles) => {
  const valid = Array.isArray(profiles)
    ? profiles.filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim() && typeof p.name === 'string' && p.name.trim())
    : [];
  const hasDefault = valid.some((p) => p.id === DEFAULT_BROKER_PROFILE.id);
  return hasDefault ? valid : [DEFAULT_BROKER_PROFILE, ...valid];
};

/**
 * Syncs normalized broker profiles to localStorage / fallback storage.
 */
export const setCachedBrokerProfiles = (profiles) => {
  const normalized = normalizeBrokerProfiles(profiles);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  } catch {
    return normalized;
  }
};

/**
 * Returns saved broker profiles
 */
export const getSavedBrokerProfiles = () => {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [DEFAULT_BROKER_PROFILE];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [DEFAULT_BROKER_PROFILE];
  } catch {
    return [DEFAULT_BROKER_PROFILE];
  }
};

/**
 * Saves or updates a broker profile
 */
export const saveBrokerProfile = (profile) => {
  if (!profile || !profile.name) return false;
  const profiles = getSavedBrokerProfiles();
  const existingIdx = profiles.findIndex((p) => p.id === profile.id);

  const updatedProfile = {
    ...profile,
    id: profile.id || `broker_profile_${Date.now()}`,
    updatedAt: new Date().toISOString(),
  };

  let updatedList = [];
  if (existingIdx >= 0) {
    updatedList = [...profiles];
    updatedList[existingIdx] = updatedProfile;
  } else {
    updatedList = [updatedProfile, ...profiles];
  }

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(updatedList));
    return updatedProfile;
  } catch {
    return false;
  }
};

export const clearCachedBrokerProfiles = () => {
  delete memoryStorage[STORAGE_KEY];
  delete memoryStorage[LEGACY_BROKER_PROFILES_STORAGE_KEY];
  if (isLocalStorageAvailable()) {
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_BROKER_PROFILES_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors in restricted environments
    }
  }
};

/**
 * Deletes a broker profile
 */
export const deleteBrokerProfile = (profileId) => {
  if (!profileId || profileId === DEFAULT_BROKER_PROFILE.id) return false;
  const profiles = getSavedBrokerProfiles();
  const updatedList = profiles.filter((p) => p.id !== profileId);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(updatedList));
    return true;
  } catch {
    return false;
  }
};
