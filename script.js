/**
 * Puzzle Master Core Logic
 */

const AudioMgr = {
    puzzle: new Audio('assets/puzzle.mp3'),
    level: new Audio('assets/level.mp3'),
    button: new Audio('assets/button.mp3'),
    play(sound) {
        if (this[sound]) {
            this[sound].currentTime = 0;
            this[sound].play().catch(e => console.log('Audio play ignored', e));
        }
    }
};

const Sparks = {
    create(x, y) {
        for(let i=0; i<15; i++) {
            const spark = document.createElement('div');
            spark.className = 'spark';
            spark.style.left = x + 'px';
            spark.style.top = y + 'px';
            const angle = Math.random() * Math.PI * 2;
            const dist = Math.random() * 50 + 20;
            spark.style.setProperty('--tx', Math.cos(angle) * dist + 'px');
            spark.style.setProperty('--ty', Math.sin(angle) * dist + 'px');
            document.body.appendChild(spark);
            setTimeout(() => spark.remove(), 1000);
        }
    }
};

// Utils
const STORAGE_KEY = 'puzzle_db';
const GMAIL_REGEX = /^[a-z0-9](\.?[a-z0-9]){5,}@g(oogle)?mail\.com$/;

const TOTAL_STAGES = 22;

const ASSETS = Array.from({length: 22}, (_, i) => `assets/images/stage_${i+1}.jpeg`);

const BACKGROUND_IMAGES = Array.from({length: 22}, (_, i) => `assets/images/stage_${i+1}.jpeg`);

const CONFIG = {
    snapDist: 30,
    baseGrid: 8
};

const DB = {
    get() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
        } catch { return []; }
    },
    save(data) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    },
    findUser(email) {
        return this.get().find(u => u.email === email);
    },
    login(email) {
        const data = this.get();
        let user = data.find(u => u.email === email);
        if (!user) {
            user = {
                email,
                currentLevel: 1,
                maxCompletedLevel: 0,
                installed: false,
                history: []
            };
            data.push(user);
        }
        // Ensure maxCompletedLevel exists for older users
        if (user.maxCompletedLevel === undefined) {
            user.maxCompletedLevel = user.currentLevel - 1;
        }
        this.save(data);
        return user;
    },
    updateMaxCompletedLevel(email, level) {
        const data = this.get();
        const user = data.find(u => u.email === email);
        if (user) {
            if (level > user.maxCompletedLevel) {
                user.maxCompletedLevel = level;
            }
            this.save(data);
        }
    },
    updateLevel(email, newLevel) {
        const data = this.get();
        const user = data.find(u => u.email === email);
        if (user) {
            user.currentLevel = newLevel;
            this.save(data);
        }
    },
    recordSessionStart(email) {
        const data = this.get();
        const user = data.find(u => u.email === email);
        if (user) {
            const now = Date.now();
            if (user.history.length > 0) {
                const last = user.history[user.history.length - 1];
                if (!last.outTime) {
                    last.outTime = now;
                    last.duration = this.calcDuration(last.inTime, last.outTime);
                }
            }
            user.history.push({
                inTime: now,
                outTime: null,
                duration: null
            });
            this.save(data);
        }
    },
    recordSessionEnd(email) {
        const data = this.get();
        const user = data.find(u => u.email === email);
        if (user && user.history.length > 0) {
            const last = user.history[user.history.length - 1];
            if (!last.outTime) {
                last.outTime = Date.now();
                last.duration = this.calcDuration(last.inTime, last.outTime);
                this.save(data);
            }
        }
    },
    calcDuration(start, end) {
        const diff = end - start;
        const seconds = Math.floor((diff / 1000) % 60);
        const minutes = Math.floor((diff / (1000 * 60)) % 60);
        const hours = Math.floor((diff / (1000 * 60 * 60)));
        return hours + 'h ' + minutes + 'm ' + seconds + 's';
    },
    markInstalled(email) {
        if (!email) return;
        const data = this.get();
        const user = data.find(u => u.email === email);
        if (user) {
            user.installed = true;
            this.save(data);
        }
    },
    deleteHistory(email, index) {
        const data = this.get();
        const user = data.find(u => u.email === email);
        if (user && user.history[index]) {
            user.history.splice(index, 1);
            this.save(data);
            return user;
        }
        return null;
    }
};

const State = {
    user: null,
    deferredInstall: null,
    currentCompletedImage: null,
    completedLevels: {},
    maxCompletedLevel: 0,
    startingLevel: 1,
    isReplaying: false
};

const UI = {
    screens: {
        login: document.getElementById('login-modal'),
        game: document.getElementById('game-interface'),
        complete: document.getElementById('complete-modal'),
        admin: document.getElementById('admin-modal'),
        history: document.getElementById('history-modal'),
        logoutConfirm: document.getElementById('logout-confirm-modal'),
        levels: document.getElementById('levels-modal'),
        celebration: document.getElementById('celebration-modal'),
        settings: document.getElementById('settings-modal'),
        about: document.getElementById('about-modal'),
        theme: document.getElementById('theme-modal')
    },
    
    init() {
        console.log('UI: Initializing Puzzle Master...');
        this.bindEvents();
        
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            State.deferredInstall = e;
            document.getElementById('install-trigger').classList.remove('hidden');
        });
        
        // Auto-login with default user - skip login screen entirely
        const DEFAULT_EMAIL = 'player@local';
        const user = DB.login(DEFAULT_EMAIL);
        State.user = user;
        localStorage.setItem('pm_session_email', DEFAULT_EMAIL);
        
        // Hide login modal and show levels screen
        this.screens.login.classList.add('hidden');
        this.screens.game.classList.add('hidden');
        this.screens.levels.classList.remove('hidden');
        document.body.style.backgroundImage = 'url(' + BACKGROUND_IMAGES[0] + ')';
        this.showLevelsModal();
        
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden' && State.user) {
                DB.recordSessionEnd(State.user.email);
            }
        });
    },

    bindEvents() {
        // PWA Dialog
        const installButton = document.getElementById('installButton');
        const cancelButton = document.getElementById('cancelButton');
        const pwaDialog = document.getElementById('pwaDialog');
        const installLogo = document.getElementById('installLogo');
        let clickCount = 0;
        let clickTimer;

        if (installLogo) {
            installLogo.addEventListener('click', () => {
                clickCount++;
                if (clickCount === 1) {
                    clickTimer = setTimeout(() => {
                        clickCount = 0;
                    }, 300);
                } else if (clickCount === 2) {
                    clearTimeout(clickTimer);
                    this.showInstallDialog();
                    clickCount = 0;
                }
            });
        }

        if (installButton) {
            installButton.addEventListener('click', async () => {
                this.hideInstallDialog();
                if (State.deferredInstall) {
                    State.deferredInstall.prompt();
                    const { outcome } = await State.deferredInstall.userChoice;
                    if (outcome === 'accepted') {
                        if (State.user) DB.markInstalled(State.user.email);
                        document.getElementById('install-trigger').classList.add('hidden');
                    }
                    State.deferredInstall = null;
                } else {
                    alert('To install this app, look for the "Add to Home Screen" option in your browser menu.');
                }
            });
        }

        if (cancelButton) {
            cancelButton.addEventListener('click', () => this.hideInstallDialog());
        }

        if (pwaDialog) {
            pwaDialog.addEventListener('click', (e) => {
                if (e.target === pwaDialog) {
                    this.hideInstallDialog();
                }
            });
        }

        document.addEventListener('click', (e) => {
            if (e.target.closest('button')) {
                AudioMgr.play('button');
            }
        });

        // Login form disabled - auto-login used instead
        // document.getElementById('login-form').addEventListener('submit', ...);
        
        document.getElementById('back-btn').addEventListener('click', () => {
             if (State.user) {
                 DB.recordSessionEnd(State.user.email);
             }
             this.screens.game.classList.add('hidden');
             this.showLevelsModal();
        });

        document.getElementById('theme-btn').addEventListener('click', () => {
             this.showThemeModal();
        });
        
        // Logout disabled - no user management
        // document.getElementById('logout-btn').addEventListener('click', ...);
        // document.getElementById('confirm-logout-btn').addEventListener('click', ...);
        // document.getElementById('cancel-logout-btn').addEventListener('click', ...);
        
        let lastTap = 0;
        document.getElementById('main-header').addEventListener('click', (e) => {
             if(e.target.closest('#logout-btn')) return;
             const now = Date.now();
             if (now - lastTap < 400) {
             }
             lastTap = now;
        });
        
        document.getElementById('close-admin').addEventListener('click', () => {
             this.screens.admin.classList.add('hidden');
             this.showLevelsModal();
        });
        
        document.getElementById('close-history').addEventListener('click', () => {
            this.screens.history.classList.add('hidden');
        });

        document.getElementById('settings-btn').addEventListener('click', () => {
            this.screens.settings.classList.remove('hidden');
        });

        document.getElementById('close-settings').addEventListener('click', () => {
            this.screens.settings.classList.add('hidden');
        });

        document.getElementById('about-btn').addEventListener('click', () => {
            this.screens.about.classList.remove('hidden');
        });

        document.getElementById('close-about').addEventListener('click', () => {
            this.screens.about.classList.add('hidden');
        });

        document.getElementById('close-theme').addEventListener('click', () => {
            this.screens.theme.classList.add('hidden');
        });

        document.getElementById('apply-theme-btn').addEventListener('click', () => {
            this.applySelectedTheme();
        });
        
        document.getElementById('login-install-btn').addEventListener('click', (e) => {
            e.preventDefault();
            this.showInstallDialog();
        });
        
        const installTrigger = document.getElementById('install-trigger');
        if (installTrigger) {
            installTrigger.addEventListener('click', () => {
                this.showInstallDialog();
            });
        }

        document.getElementById('next-level-btn').addEventListener('click', () => {
            this.screens.complete.classList.add('hidden');
            const user = State.user;
            this.startGame(user);
        });
        
        document.getElementById('download-png-btn').addEventListener('click', () => {
            DownloadHandler.downloadPNG();
        });
        
        document.getElementById('download-pdf-btn').addEventListener('click', () => {
            DownloadHandler.downloadPDF();
        });
    },
    
    showLogin() {
        console.log('UI: Showing Login Modal');
        this.screens.login.classList.remove('hidden');
        this.screens.game.classList.add('hidden');
        this.screens.levels.classList.add('hidden');
        document.body.style.backgroundImage = 'url(' + BACKGROUND_IMAGES[0] + ')';
    },
    
    startGame(user) {
        State.user = user;
        // Check if user is replaying a previous level (i.e. if played level <= maxCompleted)
        // Wait, the level played might be previous ones
        State.isReplaying = user.currentLevel <= user.maxCompletedLevel && user.maxCompletedLevel > 0;
        State.startingLevel = user.currentLevel;
        this.screens.levels.classList.add('hidden'); 
        this.screens.game.classList.remove('hidden');
document.getElementById('level-title').textContent = 'Level ' + user.currentLevel;
        
        Game.init(document.getElementById('puzzle-canvas'));
        Game.loadLevel(user.currentLevel);
    },
    
    openAdmin(isAuth = false) {
        if (isAuth) {
            this.renderAdminTable();
            this.screens.admin.classList.remove('hidden');
            this.screens.login.classList.add('hidden');
            this.screens.start.classList.add('hidden');
document.body.style.backgroundImage = 'url(assets/images/stage_1.png)';
        }
    },
    
    renderAdminTable() {
        const users = DB.get();
        const tbody = document.getElementById('admin-tbody');
        tbody.innerHTML = '';
        
        users.forEach(u => {
            let lastActiveStr = 'N/A';
            if (u.history.length > 0) {
                const last = u.history[u.history.length - 1];
                const d = new Date(last.inTime);
                lastActiveStr = d.toLocaleString();
            }
            
            const tr = document.createElement('tr');
            tr.innerHTML = '<td>' + u.email + '</td><td>' + u.currentLevel + '</td><td class="last-active-cell text-link">' + lastActiveStr + '</td><td>' + (u.installed ? 'Yes' : 'No') + '</td>';
            
            const dateCell = tr.querySelector('.last-active-cell');
            dateCell.addEventListener('click', () => {
                this.showHistory(u);
            });
            
            tbody.appendChild(tr);
        });
    },
    
    showHistory(user) {
        const modal = this.screens.history;
        document.getElementById('history-user-title').textContent = user.email.split('@')[0] + "'s History";
        const tbody = document.getElementById('history-tbody');
        
        const renderRows = (u) => {
            tbody.innerHTML = u.history.map((h, i) => {
                const inT = new Date(h.inTime).toLocaleString();
                const outT = h.outTime ? new Date(h.outTime).toLocaleString() : 'Active/Crash';
                const dur = h.duration || '-';
                return { h, originalIndex: i };
            }).reverse().map(item => {
                const h = item.h;
                const originalIndex = item.originalIndex;
                return '<tr><td>' + new Date(h.inTime).toLocaleDateString() + '</td><td>' + inT.split(',')[1] + '</td><td>' + (outT.includes('/') ? outT.split(',')[1] : outT) + '</td><td>' + dur + '</td><td class="delete-cell"><button class="delete-btn" data-email="' + u.email + '" data-index="' + originalIndex + '" title="Delete Record">🗑️</button></td></tr>';
            }).join('');
            
            const deleteBtns = tbody.querySelectorAll('.delete-btn');
            deleteBtns.forEach(btn => {
                btn.addEventListener('click', (e) => {
                    if(confirm('Are you sure you want to delete this record?')) {
                        const email = e.target.closest('button').dataset.email;
                        const idx = parseInt(e.target.closest('button').dataset.index);
                        const updatedUser = DB.deleteHistory(email, idx);
                        if (updatedUser) {
                            renderRows(updatedUser);
                        }
                    }
                });
            });
        };
        
        renderRows(user);
        modal.classList.remove('hidden');
    },
    
    showInstallDialog() {
        const pwaDialog = document.getElementById('pwaDialog');
        if (pwaDialog) {
            pwaDialog.style.display = 'flex';
        }
    },

    hideInstallDialog() {
        const pwaDialog = document.getElementById('pwaDialog');
        if (pwaDialog) {
            pwaDialog.style.display = 'none';
        }
    },

    showLevelsModal() {
        const user = State.user;
        if (!user) return;
        const levelsGrid = document.getElementById('levels-grid');
        levelsGrid.innerHTML = '';
        
        const maxCompleted = user.maxCompletedLevel || 0;
        const totalLevelsToShow = TOTAL_STAGES;
        
        for (let i = 1; i <= totalLevelsToShow; i++) {
            console.log(`Rendering level ${i}: maxCompleted=${maxCompleted}, isLocked=${i > maxCompleted + 1}`);

            const isCompleted = i <= maxCompleted;
            const isCurrent = i === maxCompleted + 1;
            const isLocked = i > maxCompleted + 1;
            
            const card = document.createElement('div');
            card.className = 'level-card ' + (isCompleted ? 'completed' : '') + ' ' + (isCurrent ? 'current' : '') + ' ' + (isLocked ? 'locked' : '');
            
            // Layout implementation: Level Number (bottom-left), Lock icon (if locked, bottom-right), Play button (center)
            card.innerHTML = '';
            
            // Play Button wrapper
            const playWrap = document.createElement('div');
            playWrap.style.flexGrow = '1';
            playWrap.style.display = 'flex';
            playWrap.style.justifyContent = 'center';
            playWrap.style.alignItems = 'center';
            playWrap.style.minHeight = '60px';
            
            if (!isLocked) {
                const playBtn = document.createElement('button');
                playBtn.className = 'level-action-btn pulse';
                playBtn.innerHTML = '<i class="fas fa-play"></i> Play';
                playBtn.style.fontSize = '1.2rem';
                playBtn.style.padding = '10px 20px';
                playBtn.style.borderRadius = '20px';
                playBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    DB.recordSessionStart(user.email);
                    this.startGame({ ...user, currentLevel: i });
                });
                playWrap.appendChild(playBtn);
            } else {
                // If locked, just a disabled play button or nothing. We will put nothing for play button.
                playWrap.innerHTML = '<i class="fas fa-lock" style="font-size:2rem;color:#ccc;"></i>';
            }
            card.appendChild(playWrap);
            
            // Downloads row (if completed)
            if (isCompleted) {
                const downloadRow = document.createElement('div');
                downloadRow.style.display = 'flex';
                downloadRow.style.justifyContent = 'center';
                downloadRow.style.gap = '8px';
                downloadRow.style.marginBottom = '10px';
                
                downloadRow.innerHTML = `
                    <button class="level-action-btn dl-img-btn" data-img="${ASSETS[i-1]}" style="background-color: #4caf50;"><i class="fas fa-image"></i> Image</button>
                    <button class="level-action-btn dl-pdf-btn" data-img="${ASSETS[i-1]}" style="background-color: #f44336;"><i class="fas fa-file-pdf"></i> PDF</button>
                `;
                
                downloadRow.querySelector('.dl-img-btn').addEventListener('click', (e) => {
                    e.stopPropagation();
                    State.currentCompletedImage = e.currentTarget.dataset.img;
                    DownloadHandler.downloadPNG();
                });
                downloadRow.querySelector('.dl-pdf-btn').addEventListener('click', (e) => {
                    e.stopPropagation();
                    State.currentCompletedImage = e.currentTarget.dataset.img;
                    DownloadHandler.downloadPDF();
                });
                card.appendChild(downloadRow);
            }
            
            // Bottom row for Level Number & Lock icon
            const bottomRow = document.createElement('div');
            bottomRow.style.display = 'flex';
            bottomRow.style.justifyContent = 'space-between';
            bottomRow.style.alignItems = 'center';
            bottomRow.style.width = '100%';
            bottomRow.style.marginTop = 'auto';
            bottomRow.style.paddingTop = '10px';
            bottomRow.style.borderTop = '1px solid rgba(255,255,255,0.4)';
            
            const lvlNum = document.createElement('span');
            lvlNum.className = 'level-number';
            lvlNum.style.fontSize = '1.2rem';
            lvlNum.style.margin = '0';
lvlNum.textContent = 'Level ' + i;
            bottomRow.appendChild(lvlNum);
            
            const iconArea = document.createElement('div');
            if (isLocked) {
                 iconArea.innerHTML = '<i class="fas fa-lock" style="color:#888;"></i>';
            } else if (isCompleted) {
                 iconArea.innerHTML = '<i class="fas fa-check-circle" style="color:#4caf50;"></i>';
            } else {
                 iconArea.innerHTML = '<i class="fas fa-gamepad" style="color:var(--primary-color);"></i>';
            }
            bottomRow.appendChild(iconArea);
            
            card.appendChild(bottomRow);
            levelsGrid.appendChild(card);
        }
        
        this.screens.login.classList.add('hidden');
        this.screens.levels.classList.remove('hidden');
        document.body.style.backgroundImage = 'url(' + BACKGROUND_IMAGES[0] + ')';
    },

    showThemeModal() {
        const themeGrid = document.getElementById('theme-grid');
        themeGrid.innerHTML = '';
        themeGrid.style.gridTemplateColumns = 'repeat(3, 1fr)'; // 9 square images (3x3 default if enough fit)
        
        // Let's use the first 9 backgrounds as available themes
        const availableThemes = BACKGROUND_IMAGES.slice(0, 9);
        State.selectedTheme = State.selectedTheme || BACKGROUND_IMAGES[0];
        
        availableThemes.forEach((bg, idx) => {
            const card = document.createElement('div');
            card.style.width = '100%';
            card.style.aspectRatio = '1 / 1';
            card.style.backgroundImage = `url(${bg})`;
            card.style.backgroundSize = 'cover';
            card.style.backgroundPosition = 'center';
            card.style.borderRadius = '10px';
            card.style.cursor = 'pointer';
            card.style.border = State.selectedTheme === bg ? '4px solid var(--primary-color)' : '2px solid transparent';
            
            card.addEventListener('click', () => {
                State.selectedTheme = bg;
                Array.from(themeGrid.children).forEach(c => c.style.border = '2px solid transparent');
                card.style.border = '4px solid var(--primary-color)';
            });
            
            themeGrid.appendChild(card);
        });
        
        this.screens.theme.classList.remove('hidden');
    },
    
    applySelectedTheme() {
        if (State.selectedTheme) {
            document.body.style.backgroundImage = `url(${State.selectedTheme})`;
        }
        this.screens.theme.classList.add('hidden');
    }
};

const Game = {
    canvas: null,
    ctx: null,
    pieces: [],
    img: null,
    
    state: {
        isDragging: false,
        selectedPiece: null,
        dragOffset: {x:0, y:0},
        zIndex: 1,
        gridSize: 8,
        cols: 8, rows: 8,
        puzzleRect: null,
        crop: null
    },

    init(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        
        window.addEventListener('resize', () => {
            this.resize();
            if (this.img) this.draw();
        });
        
        ['mousedown', 'touchstart'].forEach(evt => 
            this.canvas.addEventListener(evt, this.onDown.bind(this), {passive: false})
        );
        ['mousemove', 'touchmove'].forEach(evt => 
            window.addEventListener(evt, this.onMove.bind(this), {passive: false})
        );
        ['mouseup', 'touchend'].forEach(evt => 
            window.addEventListener(evt, this.onUp.bind(this))
        );
        
        this.resize();
    },

    resize() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    },

    loadLevel(level) {
        const assetIndex = (level - 1) % ASSETS.length;
        const assetUrl = ASSETS[assetIndex];
        
        const bgIndex = (level - 1) % BACKGROUND_IMAGES.length;
        const bgUrl = BACKGROUND_IMAGES[bgIndex];
        document.body.style.backgroundImage = 'url(' + bgUrl + ')';
        document.body.style.backgroundSize = 'cover';
        document.body.style.backdropFilter = 'blur(5px)';
        
        this.img = new Image();
        this.img.src = assetUrl;
        
        this.img.onload = () => {
            const basePieces = 30 + (level * 15);
            const imgRatio = this.img.width / this.img.height;
            
            this.state.rows = Math.max(3, Math.round(Math.sqrt(basePieces / imgRatio)));
            this.state.cols = Math.max(3, Math.round(this.state.rows * imgRatio));
            
            this.generate();
            this.draw();
        };
    },

    generate() {
        this.resize();
        
        const width = this.canvas.width;
        const height = this.canvas.height;
        const s = this.state;
        
        const HEADER_HEIGHT = 80;
        const BOTTOM_MARGIN = 20;
        const SIDE_MARGIN = width * 0.02;
        
        const availableHeight = height - HEADER_HEIGHT - BOTTOM_MARGIN;
        
        let targetW = width * 0.96;
        if (width > 800) targetW = 500;
        
        const imgRat = this.img.width / this.img.height;
        let targetH = targetW / imgRat;
        
        const maxH = availableHeight * 0.75; 
        
        if (targetH > maxH) {
            targetH = maxH;
        }
        
        const startX = (width - targetW) / 2;
        const startY = HEADER_HEIGHT + (availableHeight - targetH) / 2;
        
        s.puzzleRect = { x: startX, y: startY, w: targetW, h: targetH };
        s.crop = { x: 0, y: 0, w: this.img.width, h: this.img.height };
        
        const pieceW = targetW / s.cols;
        const pieceH = targetH / s.rows;
        
        const safeZones = [];
        const maxTabSize = Math.max(pieceW, pieceH) * 0.45; 
        const gapBuffer = 10;
        const totalBuffer = maxTabSize + gapBuffer;
        
        const topH = startY - HEADER_HEIGHT;
        const usableTopH = topH - (2 * totalBuffer);
        
        if (usableTopH > pieceH) {
            safeZones.push({
                x: SIDE_MARGIN + totalBuffer,
                y: HEADER_HEIGHT + totalBuffer,
                w: width - (SIDE_MARGIN * 2) - (2 * totalBuffer),
                h: usableTopH
            });
        }
        
        const botY = startY + targetH;
        const botH = height - botY - BOTTOM_MARGIN;
        const usableBotH = botH - (2 * totalBuffer);
        
        if (usableBotH > pieceH) {
             safeZones.push({
                x: SIDE_MARGIN + totalBuffer,
                y: botY + totalBuffer,
                w: width - (SIDE_MARGIN * 2) - (2 * totalBuffer),
                h: usableBotH
            });
        }
        
        if (safeZones.length === 0) {
            const safeY = height - pieceH - totalBuffer - BOTTOM_MARGIN;
            const safeX = SIDE_MARGIN + totalBuffer;
            const safeW = width - (2 * (SIDE_MARGIN + totalBuffer));
            
            safeZones.push({
                x: safeX, 
                y: safeY > (botY + gapBuffer) ? safeY : (botY + gapBuffer), 
                w: Math.max(pieceW, safeW), 
                h: pieceH + 5 
            });
        }

        this.pieces = [];
        
        const vTabs = [];
        for(let r=0; r<s.rows; r++) {
            vTabs[r] = [];
            for(let c=0; c<s.cols-1; c++) vTabs[r][c] = Math.random() > 0.5 ? 1 : -1;
        }
        const hTabs = [];
        for(let r=0; r<s.rows-1; r++) {
            hTabs[r] = [];
            for(let c=0; c<s.cols; c++) hTabs[r][c] = Math.random() > 0.5 ? 1 : -1;
        }

        for (let r = 0; r < s.rows; r++) {
            for (let c = 0; c < s.cols; c++) {
                const zone = safeZones[Math.floor(Math.random() * safeZones.length)];
                
                const maxPX = zone.w - pieceW;
                const maxPY = zone.h - pieceH;
                
                const finalMaxX = Math.max(0, maxPX);
                const finalMaxY = Math.max(0, maxPY);
                
                const randX = zone.x + Math.random() * finalMaxX;
                const randY = zone.y + Math.random() * finalMaxY;
                
                const tabs = {
                    top: r === 0 ? 0 : -hTabs[r-1][c],
                    right: c === s.cols-1 ? 0 : vTabs[r][c],
                    bottom: r === s.rows-1 ? 0 : hTabs[r][c],
                    left: c === 0 ? 0 : -vTabs[r][c-1]
                };
                
                const path = this.createPath(pieceW, pieceH, tabs);
                
                this.pieces.push({
                    r, c,
                    cx: startX + c * pieceW,
                    cy: startY + r * pieceH,
                    x: randX, 
                    y: randY,
                    w: pieceW, h: pieceH,
                    tabs,
                    path,
                    locked: false,
                    zIndex: 0
                });
            }
        }
    },
    
    createPath(w, h, tabs) {
        const p = new Path2D();
        const ts = Math.min(w, h) * 0.25;
        
        p.moveTo(0, 0);
        this.edge(p, 0, 0, w, 0, tabs.top, ts);
        this.edge(p, w, 0, w, h, tabs.right, ts);
        this.edge(p, w, h, 0, h, tabs.bottom, ts);
        this.edge(p, 0, h, 0, 0, tabs.left, ts);
        
        p.closePath();
        return p;
    },
    
    edge(p, x1, y1, x2, y2, type, t) {
        if (type === 0) {
            p.lineTo(x2, y2);
            return;
        }
        
        const dx = x2 - x1;
        const dy = y2 - y1;
        
        const b1x = x1 + dx * 0.35;
        const b1y = y1 + dy * 0.35;
        p.lineTo(b1x, b1y);
        
        const ang = Math.atan2(dy, dx);
        const px = -Math.sin(ang); 
        const py = Math.cos(ang);
        const s = type; 
        
        const c1x = b1x + px * t * s * 0.2;
        const c1y = b1y + py * t * s * 0.2;
        const sh1x = (x1+dx*0.5) - dx*0.1 + px * t * s * 0.9;
        const sh1y = (y1+dy*0.5) - dy*0.1 + py * t * s * 0.9;
        const tipx = (x1+dx*0.5) + px * t * s * 1.0;
        const tipy = (y1+dy*0.5) + py * t * s * 1.0;
        const sh2x = (x1+dx*0.5) + dx*0.1 + px * t * s * 0.9;
        const sh2y = (y1+dy*0.5) + dy*0.1 + py * t * s * 0.9;
        const b2x = x1 + dx * 0.65;
        const b2y = y1 + dy * 0.65;
        const c2x = b2x + px * t * s * 0.2;
        const c2y = b2y + py * t * s * 0.2;
        
        p.bezierCurveTo(c1x, c1y, sh1x, sh1y, tipx, tipy);
        p.bezierCurveTo(sh2x, sh2y, c2x, c2y, b2x, b2y);
        
        p.lineTo(x2, y2);
    },

    onDown(e) {
        e.preventDefault();
        const pos = this.getPos(e);
        
        const hit = this.pieces
            .filter(p => !p.locked)
            .sort((a,b) => b.zIndex - a.zIndex)
            .find(p => {
                const margin = p.w * 0.3;
                if(pos.x < p.x - margin || pos.x > p.x + p.w + margin || pos.y < p.y - margin || pos.y > p.y + p.h + margin) return false;
                return this.ctx.isPointInPath(p.path, pos.x - p.x, pos.y - p.y);
            });
            
        if (hit) {
            this.state.isDragging = true;
            this.state.selectedPiece = hit;
            this.state.dragOffset = { x: pos.x - hit.x, y: pos.y - hit.y };
            hit.zIndex = ++this.state.zIndex;
            this.draw();
        }
    },
    
    onMove(e) {
        if (!this.state.isDragging || !this.state.selectedPiece) return;
        e.preventDefault();
        const pos = this.getPos(e);
        const p = this.state.selectedPiece;
        
        let newX = pos.x - this.state.dragOffset.x;
        let newY = pos.y - this.state.dragOffset.y;
        
        const maxTabSize = Math.max(p.w, p.h) * 0.45; 
        
        if (newX < maxTabSize) newX = maxTabSize;
        if (newX + p.w + maxTabSize > this.canvas.width) newX = this.canvas.width - p.w - maxTabSize;
        
        const HEADER_BOUND = 80;
        if (newY < HEADER_BOUND + maxTabSize) newY = HEADER_BOUND + maxTabSize;
        if (newY + p.h + maxTabSize > this.canvas.height) newY = this.canvas.height - p.h - maxTabSize;
        
        p.x = newX;
        p.y = newY;
        this.draw();
    },
    
    onUp(e) {
        if (!this.state.isDragging || !this.state.selectedPiece) return;
        const p = this.state.selectedPiece;
        
        if (Math.hypot(p.x - p.cx, p.y - p.cy) < CONFIG.snapDist) {
            p.x = p.cx;
            p.y = p.cy;
            p.locked = true;
            p.zIndex = 0;
            AudioMgr.play('puzzle');
            Sparks.create(p.x + p.w / 2, p.y + p.h / 2);
        }
        
        this.state.isDragging = false;
        this.state.selectedPiece = null;
        this.draw();
        this.checkWin();
    },
    
    checkWin() {
        if (this.pieces.every(p => p.locked)) {
            AudioMgr.play('level');
            const user = State.user;
            if(user) {
                const completedLevel = user.currentLevel;
                
                // Update maxCompletedLevel if this is a new completion or replay completion
                // Always ensure maxCompletedLevel reflects all completed levels
                if (completedLevel >= user.maxCompletedLevel) {
                    user.maxCompletedLevel = completedLevel;
                    DB.updateMaxCompletedLevel(user.email, completedLevel);
                }
                
                // Only advance to next level if:
                // 1. This is not a replay (we're at the current highest level)
                // 2. OR we're replaying and completed the highest level
                if (!State.isReplaying || completedLevel >= user.maxCompletedLevel) {
                    user.currentLevel++;
                    DB.updateLevel(user.email, user.currentLevel);
                }
                
                DB.recordSessionEnd(user.email);
                
                const assetIndex = (completedLevel - 1) % ASSETS.length;
                State.currentCompletedImage = ASSETS[assetIndex];
                
                // Check if this is the final stage - show celebration screen
                if (completedLevel === TOTAL_STAGES) {
                    // Hide game interface and show celebration
                    UI.screens.game.classList.add('hidden');
                    if (typeof Celebration !== 'undefined') {
                        Celebration.show();
                    }
                } else {
                    // Show normal completion modal for other levels
                    const completedImageEl = document.getElementById('completed-image');
                    completedImageEl.src = State.currentCompletedImage;
                    document.getElementById('complete-modal').classList.remove('hidden');
                }
            }
        }
    },
    
    getPos(e) {
        let cx = e.clientX, cy = e.clientY;
        if (e.touches && e.touches.length) { cx = e.touches[0].clientX; cy = e.touches[0].clientY; }
        const r = this.canvas.getBoundingClientRect();
        return { x: cx - r.left, y: cy - r.top };
    },

    draw() {
        const width = this.canvas.width;
        const height = this.canvas.height;
        this.ctx.clearRect(0,0,width,height);
        
        if (!this.state.puzzleRect) return;
        
        const pr = this.state.puzzleRect;
        this.ctx.strokeStyle = 'rgba(255,20,147,0.3)';
        this.ctx.lineWidth = 2;
        this.ctx.setLineDash([5, 5]);
        this.ctx.strokeRect(pr.x, pr.y, pr.w, pr.h);
        this.ctx.setLineDash([]);
        
        const locked = this.pieces.filter(p => p.locked);
        locked.forEach(p => this.drawPiece(p));
        
        const loose = this.pieces.filter(p => !p.locked).sort((a,b) => a.zIndex - b.zIndex);
        loose.forEach(p => this.drawPiece(p));
    },
    
    drawPiece(p) {
        this.ctx.save();
        this.ctx.translate(p.x, p.y);
        
        if(!p.locked) {
            this.ctx.shadowColor = 'rgba(0,0,0,0.3)';
            this.ctx.shadowBlur = 10;
            this.ctx.shadowOffsetX = 2;
            this.ctx.shadowOffsetY = 2;
        }
        
        this.ctx.save();
        this.ctx.clip(p.path);
        
        if (this.img && this.img.complete) {
              const pr = this.state.puzzleRect;
              const cr = this.state.crop;
              const scaleX = cr.w / pr.w;
              const scaleY = cr.h / pr.h;
              
              const imgOx = cr.x + (p.c * p.w * scaleX);
              const imgOy = cr.y + (p.r * p.h * scaleY);
              
              const tabMargin = Math.max(p.w, p.h) * 0.5;
              const sx = imgOx - tabMargin * scaleX;
              const sy = imgOy - tabMargin * scaleY;
              const sw = p.w * scaleX + tabMargin * 2 * scaleX;
              const sh = p.h * scaleY + tabMargin * 2 * scaleY;
              
              const dx = -tabMargin;
              const dy = -tabMargin;
              const dw = p.w + tabMargin * 2;
              const dh = p.h + tabMargin * 2;
              
              this.ctx.drawImage(this.img, sx, sy, sw, sh, dx, dy, dw, dh);
        } else {
            this.ctx.fillStyle = '#ff69b4';
            this.ctx.fill(p.path);
        }
        
        this.ctx.restore();
        
        this.ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        this.ctx.lineWidth = 1;
        this.ctx.stroke(p.path);
        
        this.ctx.restore();
    }
};

const DownloadHandler = {
    async downloadPNG() {
        const imageUrl = State.currentCompletedImage;
        if (!imageUrl) { alert('No image available'); return; }
        
        try {
            // Fetch the image as a blob (works better for local files)
            const response = await fetch(imageUrl);
            const blob = await response.blob();
            
            // Create object URL from blob
            const objectUrl = URL.createObjectURL(blob);
            
            const link = document.createElement('a');
            link.href = objectUrl;
            link.download = 'puzzle.png';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            
            // Clean up
            setTimeout(() => URL.revokeObjectURL(objectUrl), 100);
        } catch (err) {
            console.error('Download error:', err);
            alert('Failed to download image. Please try again.');
        }
    },
    async downloadPDF() {
        const imageUrl = State.currentCompletedImage;
        if (!imageUrl) { alert('No image available'); return; }
        
        try {
            // Fetch the image as a blob
            const response = await fetch(imageUrl);
            const blob = await response.blob();
            
            // Create object URL from blob
            const objectUrl = URL.createObjectURL(blob);
            
            // Load image from blob URL
            const img = new Image();
            img.src = objectUrl;
            
            await new Promise((resolve, reject) => {
                img.onload = resolve;
                img.onerror = reject;
            });
            
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            const dataUrl = canvas.toDataURL('image/png');
            
            const jsPDF = window.jspdf.jsPDF;
            const pdf = new jsPDF({ orientation: img.width > img.height ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
            const pw = pdf.internal.pageSize.getWidth();
            const ph = pdf.internal.pageSize.getHeight();
            const r = Math.min(pw / img.width, ph / img.height);
            pdf.addImage(dataUrl, 'PNG', (pw - img.width * r) / 2, (ph - img.height * r) / 2, img.width * r, img.height * r);
            pdf.save('puzzle.pdf');
            
            // Clean up
            setTimeout(() => URL.revokeObjectURL(objectUrl), 100);
        } catch (err) {
            console.error('PDF download error:', err);
            alert('Failed to download PDF. Please try again.');
        }
    }
};

document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM ready - initializing UI');
    UI.init();
});

console.log('Script loaded - waiting for DOM ready to show levels modal');
