// command-palette.js — Cmd/Ctrl+K command palette for quick navigation
(function() {
    'use strict';

    let paletteOpen = false;
    let searchQuery = '';
    let selectedIndex = 0;
    let filteredCommands = [];

    const COMMANDS = [
        // Navigation
        { id: 'nav-home', label: 'Go to Home', icon: 'home', route: '/Student/Home', category: 'Navigation' },
        { id: 'nav-marks', label: 'Go to Marks', icon: 'chart', route: '/Student/StudentMarks', match: 'studentmarks', category: 'Navigation' },
        { id: 'nav-transcript', label: 'Go to Transcript', icon: 'file-text', route: '/Student/Transcript', match: 'transcript', category: 'Navigation' },
        { id: 'nav-attendance', label: 'Go to Attendance', icon: 'calendar', route: '/Student/StudentAttendance', match: 'studentattendance', category: 'Navigation' },
        { id: 'nav-registration', label: 'Go to Course Registration', icon: 'book-open', route: '/Student/CourseRegistrationBS', match: 'courseregistration', category: 'Navigation' },
        { id: 'nav-plo', label: 'Go to PLO Report', icon: 'bar-chart', route: '/Student/PLOMarks', category: 'Navigation' },
        { id: 'nav-study-plan', label: 'Go to Study Plan', icon: 'map', route: '/Student/TentativeStudyPlan', category: 'Navigation' },
        { id: 'nav-fee-challan', label: 'Go to Fee Challan', icon: 'file', route: '/Student/FeeChallan', category: 'Navigation' },
        { id: 'nav-fee-details', label: 'Go to Fee Details', icon: 'dollar-sign', route: '/Student/FeeDetails', category: 'Navigation' },
        { id: 'nav-feedback', label: 'Go to Course Feedback', icon: 'message-square', route: '/Student/FeedbackQuestions', category: 'Navigation' },
        
        // Actions
        { id: 'action-theme', label: 'Toggle Theme', icon: 'sun', action: 'toggleTheme', category: 'Actions' },
        { id: 'action-inflex', label: 'Toggle Inflex UI', icon: 'toggle-left', action: 'toggleInflex', category: 'Actions' },
        { id: 'action-sync', label: 'Sync Marks', icon: 'refresh-cw', action: 'syncMarks', category: 'Actions' },
        { id: 'action-styleguide', label: 'View Styleguide', icon: 'book', route: '#styleguide', category: 'Actions' },
        { id: 'action-collapse-sidebar', label: 'Toggle Sidebar', icon: 'sidebar', action: 'toggleSidebar', category: 'Actions' },

        // Study Tools
        { id: 'tools-deadlines', label: 'Study Tools: Deadlines', icon: 'clock', action: 'openStudyTools', tab: 'deadlines', category: 'Study Tools' },
        { id: 'tools-grades', label: 'Study Tools: Grade Planner', icon: 'target', action: 'openStudyTools', tab: 'grades', category: 'Study Tools' },
        { id: 'tools-timetable', label: 'Study Tools: Timetable', icon: 'grid', action: 'openStudyTools', tab: 'timetable', category: 'Study Tools' },
        { id: 'tools-rooms', label: 'Study Tools: Free Rooms', icon: 'door', action: 'openStudyTools', tab: 'rooms', category: 'Study Tools' },
    ];

    function createPaletteHTML() {
        return `
            <div id="ff-command-palette-backdrop" class="ff-command-palette-backdrop">
                <div class="ff-command-palette" role="dialog" aria-modal="true" aria-labelledby="ff-palette-title">
                    <div class="ff-command-palette-header">
                        <svg class="ff-command-search-icon" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="11" cy="11" r="8"></circle>
                            <path d="m21 21-4.35-4.35"></path>
                        </svg>
                        <input 
                            type="text" 
                            id="ff-command-input" 
                            class="ff-command-input" 
                            placeholder="Type a command or search..."
                            autocomplete="off"
                            spellcheck="false"
                        >
                        <kbd class="ff-command-kbd">ESC</kbd>
                    </div>
                    <div class="ff-command-results" id="ff-command-results">
                        <!-- Results populated by JS -->
                    </div>
                    <div class="ff-command-footer">
                        <div class="ff-command-hint">
                            <kbd>↑</kbd><kbd>↓</kbd> Navigate
                        </div>
                        <div class="ff-command-hint">
                            <kbd>↵</kbd> Select
                        </div>
                        <div class="ff-command-hint">
                            <kbd>ESC</kbd> Close
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    function getIconSVG(iconName) {
        const icons = {
            'home': '<circle cx="12" cy="12" r="10"></circle><path d="M12 2v20"></path>',
            'chart': '<path d="M3 3v18h18"></path><path d="m19 9-5 5-4-4-5 5"></path>',
            'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline>',
            'calendar': '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>',
            'book-open': '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>',
            'bar-chart': '<line x1="12" y1="20" x2="12" y2="10"></line><line x1="18" y1="20" x2="18" y2="4"></line><line x1="6" y1="20" x2="6" y2="16"></line>',
            'map': '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>',
            'file': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline>',
            'dollar-sign': '<line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>',
            'message-square': '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>',
            'sun': '<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path>',
            'toggle-left': '<rect x="1" y="5" width="22" height="14" rx="7" ry="7"></rect><circle cx="8" cy="12" r="3"></circle>',
            'refresh-cw': '<polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>',
            'book': '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>',
            'sidebar': '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="3" x2="9" y2="21"></line>',
            'clock': '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>',
            'target': '<circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="12" r="4"></circle><circle cx="12" cy="12" r="1"></circle>',
            'grid': '<rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M3 15h18M9 3v18M15 3v18"></path>',
            'door': '<path d="M13 4 5 6v14l8-2V4Z"></path><path d="M13 4h6v16h-6"></path><circle cx="10.5" cy="12" r="1"></circle>',
        };
        return icons[iconName] || '';
    }

    function renderResults() {
        const resultsContainer = document.getElementById('ff-command-results');
        if (!resultsContainer) return;

        if (filteredCommands.length === 0) {
            resultsContainer.innerHTML = `
                <div class="ff-command-empty">
                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="10"></circle>
                        <path d="M16 16s-1.5-2-4-2-4 2-4 2"></path>
                        <line x1="9" y1="9" x2="9.01" y2="9"></line>
                        <line x1="15" y1="9" x2="15.01" y2="9"></line>
                    </svg>
                    <p>No commands found</p>
                </div>
            `;
            return;
        }

        // Group by category
        const grouped = {};
        filteredCommands.forEach(cmd => {
            if (!grouped[cmd.category]) grouped[cmd.category] = [];
            grouped[cmd.category].push(cmd);
        });

        let html = '';
        Object.entries(grouped).forEach(([category, commands]) => {
            html += `<div class="ff-command-category">${category}</div>`;
            commands.forEach((cmd, idx) => {
                const globalIdx = filteredCommands.indexOf(cmd);
                const isSelected = globalIdx === selectedIndex;
                html += `
                    <div class="ff-command-item ${isSelected ? 'selected' : ''}" data-index="${globalIdx}">
                        <svg class="ff-command-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            ${getIconSVG(cmd.icon)}
                        </svg>
                        <span class="ff-command-label">${cmd.label}</span>
                    </div>
                `;
            });
        });

        resultsContainer.innerHTML = html;

        // Scroll selected into view
        const selected = resultsContainer.querySelector('.ff-command-item.selected');
        if (selected) {
            selected.scrollIntoView({ block: 'nearest' });
        }
    }

    function filterCommands(query) {
        searchQuery = query.toLowerCase();
        
        if (!searchQuery) {
            filteredCommands = [...COMMANDS];
        } else {
            filteredCommands = COMMANDS.filter(cmd => {
                return cmd.label.toLowerCase().includes(searchQuery) ||
                       cmd.category.toLowerCase().includes(searchQuery);
            });
        }
        
        selectedIndex = 0;
        renderResults();
    }

    function executeCommand(command) {
        if (command.route) {
            // Prefer the portal's own sidebar link (Flex route names vary between terms)
            let target = command.route;
            if (command.match) {
                const hit = Array.from(document.querySelectorAll('#m_aside_left a[href]')).find(a => {
                    try { return new URL(a.href, location.origin).pathname.toLowerCase().includes(command.match); } catch (e) { return false; }
                });
                if (hit) target = hit.getAttribute('href');
            }
            window.location.href = target;
        } else if (command.action) {
            switch (command.action) {
                case 'toggleTheme':
                    window.ffToggleTheme && window.ffToggleTheme();
                    break;
                case 'toggleInflex':
                    document.querySelector('#ff-topbar-controls .ff-switch')?.click();
                    break;
                case 'syncMarks':
                    document.querySelector('#ff-sync-marks-btn')?.click();
                    break;
                case 'toggleSidebar':
                    document.querySelector('#ff-sidebar-toggle')?.click();
                    break;
                case 'openStudyTools':
                    if (window.ffOpenStudyTools) window.ffOpenStudyTools(command.tab || 'deadlines');
                    break;
            }
        }
        closePalette();
    }

    function openPalette() {
        if (paletteOpen) return;
        if (!document.documentElement.classList.contains('ff-enabled')) return;

        // Create or show palette
        let backdrop = document.getElementById('ff-command-palette-backdrop');
        if (!backdrop) {
            const wrapper = document.createElement('div');
            wrapper.innerHTML = createPaletteHTML();
            document.body.appendChild(wrapper.firstElementChild);
            backdrop = document.getElementById('ff-command-palette-backdrop');

            // Event listeners
            const input = document.getElementById('ff-command-input');
            if (input) {
                input.addEventListener('input', (e) => {
                    filterCommands(e.target.value);
                });

                input.addEventListener('keydown', (e) => {
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        selectedIndex = Math.min(selectedIndex + 1, filteredCommands.length - 1);
                        renderResults();
                    } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        selectedIndex = Math.max(selectedIndex - 1, 0);
                        renderResults();
                    } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (filteredCommands[selectedIndex]) {
                            executeCommand(filteredCommands[selectedIndex]);
                        }
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        closePalette();
                    }
                });
            }

            const resultsContainer = document.getElementById('ff-command-results');
            if (resultsContainer) {
                resultsContainer.addEventListener('click', (e) => {
                    const item = e.target.closest('.ff-command-item');
                    if (item) {
                        const idx = parseInt(item.dataset.index, 10);
                        if (filteredCommands[idx]) {
                            executeCommand(filteredCommands[idx]);
                        }
                    }
                });
            }

            backdrop.addEventListener('click', (e) => {
                if (e.target === backdrop) {
                    closePalette();
                }
            });
        }

        paletteOpen = true;
        searchQuery = '';
        selectedIndex = 0;
        filterCommands('');

        backdrop.classList.add('open');
        
        // Focus input
        setTimeout(() => {
            const input = document.getElementById('ff-command-input');
            if (input) {
                input.value = '';
                input.focus();
            }
        }, 50);
    }

    function closePalette() {
        const backdrop = document.getElementById('ff-command-palette-backdrop');
        if (backdrop) {
            backdrop.classList.remove('open');
        }
        paletteOpen = false;
    }

    function initCommandPalette() {
        // Cmd/Ctrl+K listener
        document.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
                e.preventDefault();
                if (paletteOpen) {
                    closePalette();
                } else {
                    openPalette();
                }
            } else if (e.key === 'Escape' && paletteOpen) {
                closePalette();
            }
        });
    }

    window.ffOpenCommandPalette = openPalette;
    window.ffCloseCommandPalette = closePalette;

    // Auto-init
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCommandPalette);
    } else {
        initCommandPalette();
    }
})();
