// ============================================================
// auth.js — логіка входу, реєстрації та управління сесіями
// ============================================================

const AuthState = {
    currentUser: null,
    authToken: null,
    isAuthenticated: false,
};

// Функція для хешування пароля (простий SHA256)
async function hashPassword(password) {
    const encoder = new TextEncoder();
    const data = encoder.encode(password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return hashHex;
}

// Генерація унікального токену сесії
function generateSessionToken() {
    return 'token_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
}

// Збереження стану аутентифікації
function saveAuthState() {
    chrome.storage.local.set({
        authState: {
            currentUser: AuthState.currentUser,
            authToken: AuthState.authToken,
            isAuthenticated: AuthState.isAuthenticated,
            timestamp: Date.now(),
        }
    });
}

// Завантаження стану аутентифікації
function loadAuthState() {
    return new Promise(resolve => {
        chrome.storage.local.get(['authState'], result => {
            if (result && result.authState) {
                const state = result.authState;
                AuthState.currentUser = state.currentUser || null;
                AuthState.authToken = state.authToken || null;
                AuthState.isAuthenticated = state.isAuthenticated || false;
            }
            resolve(AuthState.isAuthenticated);
        });
    });
}

// Реєстрація нового користувача
async function registerUser(email, name, password) {
    try {
        const passwordHash = await hashPassword(password);
        const token = generateSessionToken();
        
        // Надсилаємо на Google Apps Script для збереження
        const response = await fetch(WEB_APP_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'registerUser',
                email: email,
                name: name,
                passwordHash: passwordHash,
                timestamp: new Date().toISOString(),
            })
        });
        
        const result = await response.json();
        
        if (result.success) {
            AuthState.currentUser = { email, name };
            AuthState.authToken = token;
            AuthState.isAuthenticated = true;
            saveAuthState();
            return { success: true, message: 'Реєстрація успішна!' };
        } else {
            return { success: false, message: result.message || 'Помилка реєстрації' };
        }
    } catch (e) {
        console.error('Registration error:', e);
        return { success: false, message: 'Помилка при реєстрації: ' + e.message };
    }
}

// Вхід користувача
async function loginUser(email, password) {
    try {
        const passwordHash = await hashPassword(password);
        const token = generateSessionToken();
        
        // Надсилаємо на Google Apps Script для перевірки
        const response = await fetch(WEB_APP_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'loginUser',
                email: email,
                passwordHash: passwordHash,
            })
        });
        
        const result = await response.json();
        
        if (result.success) {
            AuthState.currentUser = { email, name: result.name || email };
            AuthState.authToken = token;
            AuthState.isAuthenticated = true;
            saveAuthState();
            return { success: true, message: 'Вхід успішний!' };
        } else {
            return { success: false, message: result.message || 'Невірний email або пароль' };
        }
    } catch (e) {
        console.error('Login error:', e);
        return { success: false, message: 'Помилка при вході: ' + e.message };
    }
}

// Вихід користувача
function logoutUser() {
    AuthState.currentUser = null;
    AuthState.authToken = null;
    AuthState.isAuthenticated = false;
    chrome.storage.local.remove(['authState']);
}

// Отримання поточного користувача
function getCurrentUser() {
    return AuthState.currentUser;
}

// Перевірка чи користувач аутентифікований
function isUserAuthenticated() {
    return AuthState.isAuthenticated && AuthState.authToken;
}

// Запис запиту бренду в аналітику
async function recordBrandQuery(brandFullName, filter) {
    if (!isUserAuthenticated()) return;
    
    try {
        const response = await fetch(WEB_APP_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'recordAnalytics',
                email: AuthState.currentUser.email,
                brandName: brandFullName,
                filter: filter || 'all',
                timestamp: new Date().toISOString(),
            })
        });
        
        // Локальне збереження аналітики
        chrome.storage.local.get(['localAnalytics'], result => {
            const analytics = result.localAnalytics || {};
            const key = brandFullName;
            
            if (!analytics[key]) {
                analytics[key] = {
                    name: brandFullName,
                    count: 0,
                    lastFilter: filter,
                    lastDate: new Date().toISOString(),
                };
            }
            
            analytics[key].count += 1;
            analytics[key].lastFilter = filter;
            analytics[key].lastDate = new Date().toISOString();
            
            chrome.storage.local.set({ localAnalytics: analytics });
        });
        
    } catch (e) {
        console.error('Analytics error:', e);
    }
}

// Отримання локальної аналітики
function getLocalAnalytics() {
    return new Promise(resolve => {
        chrome.storage.local.get(['localAnalytics'], result => {
            resolve(result.localAnalytics || {});
        });
    });
}

// Очистити локальну аналітику
function clearLocalAnalytics() {
    chrome.storage.local.remove(['localAnalytics']);
}
