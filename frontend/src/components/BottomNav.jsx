import { useEffect, useState } from 'react';
import { BarChart2, Ellipsis, Grid2x2, Layout, Settings, Timer, Users } from 'lucide-react';

const BottomNav = ({ activeTab, setActiveTab, setShowSettings }) => {
    const [moreOpen, setMoreOpen] = useState(false);
    const navItems = [
        { key: 'dashboard', label: 'Home', icon: Layout },
        { key: 'timer', label: 'Timer', icon: Timer },
        { key: 'habits', label: 'Habits', icon: BarChart2 },
        { key: 'heatmap', label: 'Stats', icon: Grid2x2 }
    ];

    useEffect(() => {
        if (!moreOpen) return;
        const handlePointerDown = (event) => {
            if (!event.target.closest?.('.bottom-nav, .bottom-nav-more-menu')) {
                setMoreOpen(false);
            }
        };
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') setMoreOpen(false);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [moreOpen]);

    const selectTab = (key) => {
        setActiveTab(key);
        setMoreOpen(false);
    };

    return (
        <>
            <nav className="bottom-nav" aria-label="Mobile navigation">
                {navItems.map(({ key, label, icon: Icon }) => (
                    <button
                        key={key}
                        type="button"
                        onClick={() => selectTab(key)}
                        className={activeTab === key ? 'active' : ''}
                        aria-label={label}
                    >
                        <Icon size={20} />
                        <span className="bottom-nav-label">{label}</span>
                    </button>
                ))}
                <button
                    type="button"
                    onClick={() => setMoreOpen((open) => !open)}
                    className={activeTab === 'friends' ? 'active' : ''}
                    aria-label="More destinations"
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    aria-controls="bottom-nav-more-menu"
                >
                    <Ellipsis size={20} />
                    <span className="bottom-nav-label">More</span>
                </button>
            </nav>
            {moreOpen && (
                <div
                    id="bottom-nav-more-menu"
                    className="bottom-nav-more-menu"
                    role="menu"
                    aria-label="More destinations"
                >
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => selectTab('friends')}
                        className={activeTab === 'friends' ? 'active' : ''}
                    >
                        <Users size={18} />
                        <span>Friends</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            setMoreOpen(false);
                            setShowSettings(true);
                        }}
                    >
                        <Settings size={18} />
                        <span>Settings</span>
                    </button>
                </div>
            )}
        </>
    );
};

export default BottomNav;
