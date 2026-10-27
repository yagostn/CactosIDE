import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Menu, X, ArrowDown } from 'lucide-react';

interface NavLink {
  label: string;
  href: string;
}

const navLinks: NavLink[] = [
  { label: 'Produto', href: '#produto' },
  { label: 'Como funciona', href: '#como-funciona' },
  { label: 'Documentação', href: '/docs' },
  { label: 'FAQ', href: '#faq' },
];

export interface CactosNavbarProps {
  onLogin?: () => void;
  onDownload?: () => void;
}

export const CactosNavbar = ({ onLogin, onDownload }: CactosNavbarProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 40);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const toggleMenu = () => setIsOpen((prev) => !prev);

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 flex justify-center w-full pointer-events-none transition-all duration-300 ease-out ${
        isScrolled ? 'pt-3.5 pb-2 px-4' : 'pt-0 pb-0 px-0'
      }`}
    >
      {/* Dynamic Navbar: Full Width at Hero, Floating Pill on Scroll */}
      <div
        className={`flex items-center justify-between pointer-events-auto transition-all duration-300 ease-out relative z-10 ${
          isScrolled
            ? 'w-full max-w-4xl px-5 py-2.5 rounded-full bg-[#111714]/85 border border-[#29332e] shadow-[0_16px_40px_rgba(0,0,0,0.5)] backdrop-blur-xl'
            : 'w-full max-w-full px-6 md:px-12 lg:px-16 py-4 rounded-none bg-[#080b09]/60 border-b border-[#29332e]/70 border-t-0 border-l-0 border-r-0 shadow-none backdrop-blur-md'
        }`}
      >
        {/* Brand (Logo + Name) */}
        <a
          href="#inicio"
          className="flex items-center gap-2.5 text-[#f4f7f4] font-bold text-lg tracking-tighter hover:opacity-90 transition-opacity"
        >
          <motion.img
            src="/brand/cactos-mark-green.png"
            alt="Cactos Logo"
            className="w-7 h-7 object-contain drop-shadow-[0_0_10px_rgba(67,217,154,0.35)]"
            initial={{ scale: 0.85 }}
            animate={{ scale: 1 }}
            whileHover={{ rotate: 12, scale: 1.08 }}
            transition={{ duration: 0.25 }}
          />
          <span className="font-semibold text-base tracking-tight text-[#f4f7f4]">cactos</span>
        </a>

        {/* Desktop Navigation Links */}
        <nav className="hidden md:flex items-center space-x-7">
          {navLinks.map((link) => (
            <motion.div
              key={link.label}
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              whileHover={{ y: -1 }}
            >
              <a
                href={link.href}
                className="text-xs text-[#b1bcb5] hover:text-[#67f0b2] font-medium transition-colors"
              >
                {link.label}
              </a>
            </motion.div>
          ))}
        </nav>

        {/* Desktop Action Buttons */}
        <div className="hidden md:flex items-center gap-3">
          <button
            onClick={onLogin}
            data-action="login"
            className="text-xs text-[#b1bcb5] hover:text-[#f4f7f4] font-medium px-3 py-1.5 transition-colors cursor-pointer"
          >
            Entrar
          </button>

          <motion.button
            onClick={onDownload}
            data-action="download"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.97 }}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-[#07120c] bg-[#43d99a] hover:bg-[#67f0b2] rounded-full shadow-[0_4px_16px_rgba(67,217,154,0.25)] transition-all cursor-pointer"
          >
            <span>Baixar a IDE</span>
            <ArrowDown className="w-3.5 h-3.5" />
          </motion.button>
        </div>

        {/* Mobile Menu Button */}
        <motion.button
          className="md:hidden flex items-center p-1 text-[#f4f7f4] hover:text-[#43d99a] transition-colors"
          onClick={toggleMenu}
          whileTap={{ scale: 0.9 }}
          aria-label="Abrir menu"
        >
          {isOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </motion.button>
      </div>

      {/* Mobile Menu Fullscreen Overlay */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            className="fixed inset-0 bg-[#080b09]/95 backdrop-blur-2xl z-50 pt-20 px-6 md:hidden flex flex-col justify-between pb-10 pointer-events-auto"
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.25 }}
          >
            {/* Top Close Row */}
            <div className="flex items-center justify-between pb-6 border-b border-white/10">
              <div className="flex items-center gap-2">
                <img
                  src="/brand/cactos-mark-green.png"
                  alt="Cactos Logo"
                  className="w-7 h-7 object-contain"
                />
                <span className="font-bold text-lg text-white">cactos</span>
              </div>
              <button
                className="p-2 text-[#b1bcb5] hover:text-white cursor-pointer"
                onClick={toggleMenu}
                aria-label="Fechar menu"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            {/* Links List */}
            <div className="flex flex-col space-y-5 my-auto">
              {navLinks.map((link, i) => (
                <motion.div
                  key={link.label}
                  initial={{ opacity: 0, x: -15 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.08 + 0.1 }}
                  exit={{ opacity: 0, x: -15 }}
                >
                  <a
                    href={link.href}
                    className="text-lg text-[#f4f7f4] font-medium hover:text-[#43d99a] transition-colors"
                    onClick={toggleMenu}
                  >
                    {link.label}
                  </a>
                </motion.div>
              ))}
            </div>

            {/* Mobile Action Buttons */}
            <div className="flex flex-col gap-3 pt-6 border-t border-white/10">
              <button
                onClick={() => {
                  toggleMenu();
                  onLogin?.();
                }}
                className="w-full py-3 text-sm font-medium text-[#f4f7f4] border border-white/15 rounded-xl hover:bg-white/5 transition-colors cursor-pointer"
              >
                Entrar
              </button>
              <button
                onClick={() => {
                  toggleMenu();
                  onDownload?.();
                }}
                className="w-full py-3 text-sm font-semibold text-[#07120c] bg-[#43d99a] hover:bg-[#67f0b2] rounded-xl shadow-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Baixar a IDE</span>
                <ArrowDown className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};
