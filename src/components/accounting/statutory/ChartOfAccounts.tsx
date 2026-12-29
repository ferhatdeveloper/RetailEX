import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import {
    listGlAccounts,
    createGlAccount,
    ensureGlChartSeeded,
    getTrialBalance,
    type GlAccountType,
    type GlBalanceType,
} from '../../../services/glMizanService';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { toast } from 'sonner';
import {
    ChevronRight,
    ChevronDown,
    Plus,
    MoreHorizontal,
    Search,
    Filter,
    Download,
    FolderOpen,
    FileText,
    Edit2,
    Trash2
} from 'lucide-react';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '../../ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../ui/dialog';
import { Label } from '../../ui/label';
import { ScrollArea } from '../../ui/scroll-area';

// Types for Chart of Accounts
export interface Account {
    logicalref: number;
    code: string;
    name: string;
    parent_code?: string;
    account_type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
    level: number; // 0, 1, 2...
    balance_type: 0 | 1; // 0: Debit, 1: Credit
    balance?: number; // Calculated or fetched
    children?: Account[];
    is_group?: boolean; // UI helper
}

// Recursive Account Item Component
const AccountItem = ({
    account,
    level = 0,
    onToggle,
    expanded,
    onAddSubAccount,
    onEditAccount,
    darkMode
}: {
    account: Account,
    level?: number,
    onToggle: (code: string) => void,
    expanded: Set<string>,
    onAddSubAccount: (account: Account) => void,
    onEditAccount: (account: Account) => void,
    darkMode: boolean
}) => {
    const { tm } = useLanguage();
    const isExpanded = expanded.has(account.code);
    const hasChildren = account.children && account.children.length > 0;

    // Padding based on tree level
    const paddingLeft = `${level * 24 + 12}px`;

    return (
        <div className="select-none">
            <div
                className={`flex items-center py-2 pr-4 hover:bg-gray-100 dark:hover:bg-gray-800 border-b border-gray-100 dark:border-gray-800 transition-colors group
          ${account.level === 0 ? 'bg-gray-50/50 dark:bg-gray-800/30 font-semibold' : ''}
        `}
                style={{ paddingLeft }}
            >
                {/* Toggle Button / Icon */}
                <div
                    className="mr-2 cursor-pointer w-6 h-6 flex items-center justify-center rounded hover:bg-gray-200 dark:hover:bg-gray-700 transition"
                    onClick={(e) => {
                        e.stopPropagation();
                        // Always allow toggle if it might have children (could be lazy loaded in future)
                        onToggle(account.code);
                    }}
                >
                    {hasChildren ? (
                        isExpanded ? <ChevronDown className="w-4 h-4 text-gray-500" /> : <ChevronRight className="w-4 h-4 text-gray-500" />
                    ) : (
                        <div className="w-4 h-4" />
                    )}
                </div>

                {/* Icon based on group/detail - simple heuristic: if level < 2 assume group or has children */}
                <div className="mr-3 text-blue-600 dark:text-blue-400">
                    {hasChildren || account.level < 2 ? <FolderOpen className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                </div>

                {/* Code & Name */}
                <div className="flex-1 flex items-center gap-3">
                    <span className={`font-mono text-sm ${account.level < 1 ? 'font-bold' : ''} text-gray-600 dark:text-gray-400`}>
                        {account.code}
                    </span>
                    <span className={`text-sm ${account.level < 1 ? 'font-bold' : 'font-medium'} ${darkMode ? 'text-gray-200' : 'text-gray-900'}`}>
                        {account.name}
                    </span>
                </div>

                <div className="text-right w-32 font-mono text-sm mr-6">
                    <span className={Math.abs(account.balance || 0) < 0.005 ? 'text-gray-400' : (darkMode ? 'text-gray-100' : 'text-gray-900')}>
                        {new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(account.balance || 0)}
                    </span>
                </div>

                {/* Actions Menu */}
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="h-8 w-8 p-0 opacity-0 group-hover:opacity-100 transition-opacity">
                            <MoreHorizontal className="w-4 h-4" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => onAddSubAccount(account)}>
                            <Plus className="w-4 h-4 mr-2" />
                            {tm('accAddSubAccount')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onEditAccount(account)}>
                            <Edit2 className="w-4 h-4 mr-2" />
                            {tm('edit')}
                        </DropdownMenuItem>
                        {!hasChildren && (
                            <DropdownMenuItem className="text-red-600">
                                <Trash2 className="w-4 h-4 mr-2" />
                                {tm('delete')}
                            </DropdownMenuItem>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>

            {/* Children */}
            {isExpanded && hasChildren && (
                <div>
                    {account.children!.map(child => (
                        <AccountItem
                            key={child.code}
                            account={child}
                            level={level + 1}
                            onToggle={onToggle}
                            expanded={expanded}
                            onAddSubAccount={onAddSubAccount}
                            onEditAccount={onEditAccount}
                            darkMode={darkMode}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

export function ChartOfAccounts() {
    const { tm } = useLanguage();
    const { darkMode } = useTheme();

    // Enterprise Context
    const { selectedFirm, selectedPeriod } = useFirmaDonem();

    const [accounts, setAccounts] = useState<Account[]>([]);
    const [loading, setLoading] = useState(false);
    const [expanded, setExpanded] = useState<Set<string>>(new Set(['100', '102', '120', '320', '600'])); // Default expanded
    const [searchQuery, setSearchQuery] = useState('');

    // Modal states
    const [showAddModal, setShowAddModal] = useState(false);
    const [selectedParent, setSelectedParent] = useState<Account | null>(null);

    // Form States
    const [newAccountCode, setNewAccountCode] = useState('');
    const [newAccountName, setNewAccountName] = useState('');

    useEffect(() => {
        if (selectedFirm && selectedPeriod) {
            loadAccounts();
        } else {
            setAccounts([]);
        }
    }, [selectedFirm, selectedPeriod]);

    const loadAccounts = async () => {
        if (!selectedFirm || !selectedPeriod) return;

        setLoading(true);
        try {
            await ensureGlChartSeeded();
            const [flat, mizan] = await Promise.all([
                listGlAccounts({ activeOnly: true }),
                getTrialBalance({ include_zero: true }),
            ]);
            const netByCode = new Map(mizan.rows.map((r) => [r.account_code, r.net_balance]));
            const data: Account[] = flat.map((a, idx) => {
                const net = netByCode.get(a.code) || 0;
                const display = a.balance_type === 'credit' ? -net : net;
                return {
                    logicalref: idx + 1,
                    code: a.code,
                    name: a.name,
                    parent_code: a.parent_code || undefined,
                    account_type: a.account_type as Account['account_type'],
                    level: a.level,
                    balance_type: (a.balance_type === 'credit' ? 1 : 0) as 0 | 1,
                    balance: display,
                    is_group: !a.is_detail,
                };
            });
            setAccounts(rollupAccountBalances(buildAccountTree(data)));
        } catch (error: any) {
            console.error('Error loading accounts:', error);
            toast.error(error?.message || String(error));
            setAccounts([]);
        } finally {
            setLoading(false);
        }
    };

    const buildAccountTree = (flatAccounts: Account[]): Account[] => {
        const accountMap = new Map<string, Account>();
        const rootAccounts: Account[] = [];

        // 1. Map all accounts
        flatAccounts.forEach(acc => {
            accountMap.set(acc.code, { ...acc, children: [] });
        });

        // 2. Build Hierarchy
        flatAccounts.forEach(acc => {
            const current = accountMap.get(acc.code)!;
            // Determine parent code logic (e.g. 100.01 -> parent 100)
            // But if specific parent_code field exists, use it. Code based logic is fallback.

            let parentCode = acc.parent_code;

            // Fallback logic if parent_code is null but structure implies parent
            if (!parentCode && acc.code.includes('.')) {
                parentCode = acc.code.substring(0, acc.code.lastIndexOf('.'));
            } else if (!parentCode && acc.code.length > 1 && !acc.code.includes('.')) {
                // E.g. 10 -> 1
                // Tek Düzen logic: 1 -> 10 -> 100
                // This is tricky without strict rules, relying on database `parent_code` is safer
            }

            if (parentCode && accountMap.has(parentCode)) {
                accountMap.get(parentCode)!.children!.push(current);
            } else {
                rootAccounts.push(current);
            }
        });

        return rootAccounts;
    };

    const rollupAccountBalances = (nodes: Account[]): Account[] => {
        const walk = (acc: Account): number => {
            const own = acc.balance || 0;
            const childSum = (acc.children || []).reduce((s, c) => s + walk(c), 0);
            acc.balance = own + childSum;
            return acc.balance;
        };
        nodes.forEach(walk);
        return nodes;
    };

    const toggleNode = (code: string) => {
        const newExpanded = new Set(expanded);
        if (newExpanded.has(code)) {
            newExpanded.delete(code);
        } else {
            newExpanded.add(code);
        }
        setExpanded(newExpanded);
    };

    const handleAddSubAccount = (parent: Account) => {
        setSelectedParent(parent);
        setNewAccountCode(`${parent.code}.`);
        setNewAccountName('');
        setShowAddModal(true);
    };

    const createAccount = async () => {
        if (!selectedFirm || !selectedPeriod || !newAccountCode || !newAccountName) return;

        try {
            const balanceType: GlBalanceType =
                selectedParent?.balance_type === 1 ? 'credit' : 'debit';
            await createGlAccount({
                code: newAccountCode,
                name: newAccountName,
                parent_code: selectedParent?.code,
                level: (selectedParent?.level || 0) + 1,
                account_type: (selectedParent?.account_type || 'asset') as GlAccountType,
                balance_type: balanceType,
                is_detail: true,
            });

            toast.success(tm('accAccountCreated'));
            setShowAddModal(false);
            loadAccounts();
        } catch (error: any) {
            toast.error(error?.message || String(error));
        }
    };

    const handleEditAccount = (account: Account) => {
        toast.info(`${account.name} — ${tm('edit')}`);
    };

    return (
        <div className="h-full flex flex-col">
            {/* Toolbar */}
            <div className={`p-4 border-b flex items-center justify-between gap-4 ${darkMode ? 'bg-gray-800/50 border-gray-700' : 'bg-white border-gray-100'}`}>
                <div className="flex items-center gap-2 flex-1 max-w-md">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                        <Input
                            placeholder={tm('accSearchAccount')}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="pl-9"
                        />
                    </div>
                    <Button variant="outline" size="icon">
                        <Filter className="w-4 h-4 text-gray-500" />
                    </Button>
                </div>

                <div className="flex items-center gap-2">
                    <Button variant="outline" className="gap-2">
                        <Download className="w-4 h-4" />
                        Excel
                    </Button>
                    <Button className="gap-2 bg-blue-600 hover:bg-blue-700 text-white" disabled={loading}>
                        <Plus className="w-4 h-4" />
                        {tm('accNewMainAccount')}
                    </Button>
                </div>
            </div>

            {/* Tree Content */}
            <ScrollArea className="flex-1">
                <div className="min-w-[800px]">
                    {/* Header */}
                    <div className={`flex items-center px-4 py-2 text-xs font-semibold uppercase tracking-wider ${darkMode ? 'bg-gray-800 text-gray-400' : 'bg-gray-100 text-gray-500'}`}>
                        <div className="w-8"></div> {/* Spacer for toggle/icon */}
                        <div className="w-8"></div> {/* Spacer for folder icon */}
                        <div className="flex-1">{tm('accAccountCodeName')}</div>
                        <div className="w-32 text-right mr-12">{tm('balance')}</div>
                    </div>

                    {/* List */}
                    <div className="pb-4">
                        {loading ? (
                            <div className="p-8 text-center text-gray-500">{tm('accChartLoading')}</div>
                        ) : accounts.length === 0 ? (
                            <div className="p-8 text-center text-gray-500">
                                {selectedFirm ? tm('accChartEmpty') : tm('accSelectFirmPeriod')}
                            </div>
                        ) : (
                            accounts.map(account => (
                                <AccountItem
                                    key={account.code}
                                    account={account}
                                    onToggle={toggleNode}
                                    expanded={expanded}
                                    onAddSubAccount={handleAddSubAccount}
                                    onEditAccount={handleEditAccount}
                                    darkMode={darkMode}
                                />
                            ))
                        )}
                    </div>
                </div>
            </ScrollArea>

            {/* Add Account Modal */}
            <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{tm('accNewSubAccount')}</DialogTitle>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="grid gap-2">
                            <Label>{tm('accParentAccount')}</Label>
                            <div className={`p-2 rounded border ${darkMode ? 'bg-gray-800 border-gray-700' : 'bg-gray-100 border-gray-200'}`}>
                                <span className="font-mono font-bold mr-2">{selectedParent?.code}</span>
                                <span>{selectedParent?.name}</span>
                            </div>
                        </div>
                        <div className="grid gap-2">
                            <Label>{tm('accAccountCode')}</Label>
                            <Input
                                value={newAccountCode}
                                onChange={(e) => setNewAccountCode(e.target.value)}
                                placeholder={`${selectedParent?.code}.XX`}
                            />
                        </div>
                        <div className="grid gap-2">
                            <Label>{tm('accAccountName')}</Label>
                            <Input
                                value={newAccountName}
                                onChange={(e) => setNewAccountName(e.target.value)}
                                placeholder={tm('accAccountName')}
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setShowAddModal(false)}>{tm('cancel')}</Button>
                        <Button onClick={createAccount}>{tm('save')}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}

