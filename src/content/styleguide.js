// styleguide.js — Component library documentation page
(function() {
    'use strict';

    function renderStyleguide() {
        // Create #ff-root if it doesn't exist
        let root = document.getElementById('ff-root');
        if (!root) {
            root = document.createElement('div');
            root.id = 'ff-root';
            const contentArea = document.querySelector('.m-content, .m-body, main') || document.body;
            contentArea.appendChild(root);
        }

        const html = `
            <div class="ff-styleguide">
                <div class="ff-styleguide-header">
                    <h1 class="ff-display-lg" style="margin: 0;">Inflex Design System</h1>
                    <p class="ff-body" style="color: var(--text-muted); margin-top: var(--space-2);">
                        Component primitives and design tokens for the Inflex UI
                    </p>
                </div>

                <nav class="ff-styleguide-nav">
                    <a href="#colors" class="ff-styleguide-nav-link">Colors</a>
                    <a href="#typography" class="ff-styleguide-nav-link">Typography</a>
                    <a href="#buttons" class="ff-styleguide-nav-link">Buttons</a>
                    <a href="#badges" class="ff-styleguide-nav-link">Badges</a>
                    <a href="#cards" class="ff-styleguide-nav-link">Cards</a>
                    <a href="#stats" class="ff-styleguide-nav-link">Stats</a>
                    <a href="#forms" class="ff-styleguide-nav-link">Forms</a>
                    <a href="#tables" class="ff-styleguide-nav-link">Tables</a>
                    <a href="#progress" class="ff-styleguide-nav-link">Progress</a>
                    <a href="#tabs" class="ff-styleguide-nav-link">Tabs</a>
                </nav>

                <!-- Colors -->
                <section id="colors" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Colors</h2>
                    <p class="ff-body-sm ff-text-muted">Warm neutrals with a saffron accent</p>
                    
                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Base Colors</h3>
                        <div class="ff-color-grid">
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--bg);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--bg</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Background</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--bg-elevated);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--bg-elevated</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Cards</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--surface);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--surface</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Surface</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--border);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--border</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Borders</div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Text Colors</h3>
                        <div class="ff-color-grid">
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--text);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--text</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Primary</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--text-muted);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--text-muted</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Muted</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--text-subtle);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--text-subtle</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Subtle</div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Semantic Colors</h3>
                        <div class="ff-color-grid">
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--accent);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--accent</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Accent</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--success);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--success</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Success</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--warning);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--warning</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Warning</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--danger);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--danger</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Danger</div>
                                </div>
                            </div>
                            <div class="ff-color-swatch">
                                <div class="ff-color-box" style="background: var(--info);"></div>
                                <div class="ff-color-label">
                                    <div class="ff-mono-sm">--info</div>
                                    <div class="ff-text-muted" style="font-size: var(--text-2xs);">Info</div>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                <!-- Typography -->
                <section id="typography" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Typography</h2>
                    <p class="ff-body-sm ff-text-muted">Three font families for different purposes</p>
                    
                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Display (Instrument Serif)</h3>
                        <div class="ff-display-xl">The quick brown fox</div>
                        <div class="ff-display-lg">The quick brown fox</div>
                        <div class="ff-display-md">The quick brown fox</div>
                        <div class="ff-display-sm">The quick brown fox</div>
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">UI Text (Instrument Sans)</h3>
                        <div class="ff-heading-xl">Heading XL — The quick brown fox</div>
                        <div class="ff-heading-lg">Heading LG — The quick brown fox</div>
                        <div class="ff-heading-md">Heading MD — The quick brown fox</div>
                        <div class="ff-body-lg">Body LG — The quick brown fox jumps over the lazy dog</div>
                        <div class="ff-body">Body — The quick brown fox jumps over the lazy dog</div>
                        <div class="ff-body-sm">Body SM — The quick brown fox jumps over the lazy dog</div>
                        <div class="ff-label">Label — Uppercase Small Caps</div>
                        <div class="ff-label-sm">Label SM — Uppercase Small Caps</div>
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Monospace (JetBrains Mono)</h3>
                        <div class="ff-mono-lg">3.67 GPA · k21-1234 · 100%</div>
                        <div class="ff-mono">3.67 GPA · k21-1234 · 100%</div>
                        <div class="ff-mono-sm">3.67 GPA · k21-1234 · 100%</div>
                    </div>
                </section>

                <!-- Buttons -->
                <section id="buttons" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Buttons</h2>
                    
                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Variants</h3>
                        <div style="display: flex; gap: var(--space-3); flex-wrap: wrap;">
                            <button class="ff-btn ff-btn-primary">Primary</button>
                            <button class="ff-btn ff-btn-secondary">Secondary</button>
                            <button class="ff-btn ff-btn-ghost">Ghost</button>
                            <button class="ff-btn ff-btn-danger">Danger</button>
                            <button class="ff-btn ff-btn-primary" disabled>Disabled</button>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Sizes</h3>
                        <div style="display: flex; gap: var(--space-3); align-items: center; flex-wrap: wrap;">
                            <button class="ff-btn ff-btn-primary ff-btn-sm">Small</button>
                            <button class="ff-btn ff-btn-primary">Default</button>
                            <button class="ff-btn ff-btn-primary ff-btn-lg">Large</button>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Icon Buttons</h3>
                        <div style="display: flex; gap: var(--space-3); flex-wrap: wrap;">
                            <button class="ff-icon-btn" title="Settings">
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M12 1v6m0 6v6"></path></svg>
                            </button>
                            <button class="ff-icon-btn" title="Search">
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.35-4.35"></path></svg>
                            </button>
                            <button class="ff-icon-btn" disabled title="Disabled">
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
                            </button>
                        </div>
                    </div>
                </section>

                <!-- Badges -->
                <section id="badges" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Badges</h2>
                    <div style="display: flex; gap: var(--space-3); flex-wrap: wrap;">
                        <span class="ff-badge ff-badge-accent">Accent</span>
                        <span class="ff-badge ff-badge-success">Success</span>
                        <span class="ff-badge ff-badge-warning">Warning</span>
                        <span class="ff-badge ff-badge-danger">Danger</span>
                        <span class="ff-badge ff-badge-info">Info</span>
                        <span class="ff-badge ff-badge-neutral">Neutral</span>
                    </div>
                </section>

                <!-- Cards -->
                <section id="cards" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Cards</h2>
                    
                    <div class="ff-card" style="max-width: 32rem;">
                        <div class="ff-card-header">
                            <h3 class="ff-card-title">Card Title</h3>
                            <button class="ff-btn ff-btn-sm ff-btn-ghost">Action</button>
                        </div>
                        <div class="ff-card-body">
                            <p class="ff-body" style="margin: 0;">
                                This is a card with header, body, and an action button. 
                                Cards are the primary container for content.
                            </p>
                        </div>
                    </div>
                </section>

                <!-- Stats -->
                <section id="stats" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Stats</h2>
                    <div style="display: flex; gap: var(--space-8); flex-wrap: wrap;">
                        <div class="ff-stat">
                            <div class="ff-stat-label">CGPA</div>
                            <div class="ff-stat-value ff-tabular">3.67</div>
                            <div class="ff-stat-help">Out of 4.00</div>
                        </div>
                        <div class="ff-stat">
                            <div class="ff-stat-label">Credits</div>
                            <div class="ff-stat-value ff-tabular">96</div>
                            <div class="ff-stat-help">120 total</div>
                        </div>
                        <div class="ff-stat">
                            <div class="ff-stat-label">Attendance</div>
                            <div class="ff-stat-value ff-tabular">92%</div>
                            <div class="ff-stat-help">Above threshold</div>
                        </div>
                    </div>
                </section>

                <!-- Forms -->
                <section id="forms" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Forms</h2>
                    
                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Input</h3>
                        <input type="text" class="ff-input" placeholder="Enter text..." style="max-width: 20rem;">
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Select</h3>
                        <select class="ff-select" style="max-width: 20rem;">
                            <option>Option 1</option>
                            <option>Option 2</option>
                            <option>Option 3</option>
                        </select>
                    </div>
                </section>

                <!-- Tables -->
                <section id="tables" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Tables</h2>
                    <table class="ff-table">
                        <thead>
                            <tr>
                                <th>Course</th>
                                <th>Code</th>
                                <th>Grade</th>
                                <th class="ff-text-right">GPA</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>Data Structures</td>
                                <td class="ff-mono-sm">CS2001</td>
                                <td><span class="ff-badge ff-badge-success">A</span></td>
                                <td class="ff-mono-sm ff-text-right">4.00</td>
                            </tr>
                            <tr>
                                <td>Algorithms</td>
                                <td class="ff-mono-sm">CS2002</td>
                                <td><span class="ff-badge ff-badge-success">A-</span></td>
                                <td class="ff-mono-sm ff-text-right">3.67</td>
                            </tr>
                            <tr>
                                <td>Database Systems</td>
                                <td class="ff-mono-sm">CS2003</td>
                                <td><span class="ff-badge ff-badge-info">B+</span></td>
                                <td class="ff-mono-sm ff-text-right">3.33</td>
                            </tr>
                        </tbody>
                    </table>
                </section>

                <!-- Progress -->
                <section id="progress" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Progress Bars</h2>
                    
                    <div class="ff-styleguide-group">
                        <div class="ff-progress">
                            <div class="ff-progress-bar" style="width: 75%;"></div>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <div class="ff-progress">
                            <div class="ff-progress-bar ff-progress-bar-success" style="width: 90%;"></div>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <div class="ff-progress">
                            <div class="ff-progress-bar ff-progress-bar-warning" style="width: 60%;"></div>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <div class="ff-progress">
                            <div class="ff-progress-bar ff-progress-bar-danger" style="width: 35%;"></div>
                        </div>
                    </div>
                </section>

                <!-- Tabs -->
                <section id="tabs" class="ff-styleguide-section">
                    <h2 class="ff-heading-lg">Tabs</h2>
                    
                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Default Tabs</h3>
                        <div class="ff-tabs">
                            <button class="ff-tab ff-tab-active">Overview</button>
                            <button class="ff-tab">Details</button>
                            <button class="ff-tab">Settings</button>
                        </div>
                    </div>

                    <div class="ff-styleguide-group">
                        <h3 class="ff-heading-sm">Segmented Control</h3>
                        <div class="ff-tabs-segmented">
                            <button class="ff-tab ff-tab-active">Week</button>
                            <button class="ff-tab">Month</button>
                            <button class="ff-tab">Year</button>
                        </div>
                    </div>
                </section>
            </div>
        `;

        root.innerHTML = html;
    }

    // Auto-render if on /styleguide route
    function checkStyleguideRoute() {
        const path = location.href.toLowerCase();
        if (path.includes('/styleguide') || path.includes('#styleguide')) {
            renderStyleguide();
        }
    }

    window.ffRenderStyleguide = renderStyleguide;
    
    // Listen for navigation
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('popstate', checkStyleguideRoute);
        window.addEventListener('hashchange', checkStyleguideRoute);
    }

    // Check on load
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', checkStyleguideRoute);
    } else {
        checkStyleguideRoute();
    }
})();
