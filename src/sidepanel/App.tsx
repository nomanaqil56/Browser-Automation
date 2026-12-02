import { useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { requestOriginPermission } from '@/background/permissions';
import { Header, type SidePanelTabId } from './components/Header';
import { useExtensionState } from './hooks/useExtensionState';
import { AgentMdPage } from './pages/AgentMdPage';
import { ChatPage } from './pages/ChatPage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { WorkspacePage } from './pages/WorkspacePage';

export function App() {
  const [activeTab, setActiveTab] = useState<SidePanelTabId>('dashboard');
  const state = useExtensionState();
  const theme = state.settings.general.theme;
  const isDark = theme === 'dark';

  const activeSession = state.activeSession;
  const activeProblem = activeSession?.problem ?? state.pageContext?.problem ?? null;
  const selectedLanguage =
    activeSession?.selectedLanguage ?? state.settings.general.defaultLanguage;
  const workspaceCode = activeSession?.workspaceCode ?? '';

  const handleGenerateSolution = async () => {
    if (!activeProblem) return;
    setActiveTab('chat');
    const result = await state.runAIAction({
      task: 'solve',
      userDisplayText: `Generate ${selectedLanguage} solution for "${activeProblem.title}"`,
    });
    if (result && (result as { solution?: unknown }).solution) {
      setActiveTab('workspace');
    }
  };

  const handleExplainSolution = async () => {
    if (!workspaceCode.trim()) return;
    setActiveTab('chat');
    await state.runAIAction({
      task: 'explain',
      userDisplayText: `Explain current ${selectedLanguage} code`,
      code: workspaceCode,
    });
  };

  const handleRegenerateLast = async () => {
    const msgs = activeSession?.messages ?? [];
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    await state.runAIAction({
      task: lastUser.actionType ?? 'chat',
      userDisplayText: lastUser.content,
      prompt: lastUser.content,
    });
  };

  return (
    <div
      className={`flex h-screen flex-col ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
      }`}
    >
      <Header
        connectionStatus={state.connectionStatus}
        agentStatus={state.agentState?.status ?? null}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewConversation={() => {
          void state.startNewSession().then(() => setActiveTab('chat'));
        }}
        onOpenSettings={() =>
          setActiveTab((prev) => (prev === 'settings' ? 'dashboard' : 'settings'))
        }
        onRetestConnection={() => {
          void state.testConnection();
          void state.refreshGeminiStatus();
        }}
        onEmergencyStop={() => void state.stopAgent()}
        theme={theme}
      />

      {state.errorBanner && (
        <div
          role="alert"
          className="shrink-0 mx-3 mt-2 flex items-start justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-2 text-xs text-rose-200"
        >
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
            <span className="break-words">{state.errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => state.setErrorBanner(null)}
            aria-label="Dismiss error"
            className="shrink-0 rounded p-0.5 hover:bg-rose-500/20"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {state.statusNotice && (
        <div className="shrink-0 mx-3 mt-2 flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{state.statusNotice}</span>
        </div>
      )}

      <main className="flex-1 min-h-0 overflow-y-auto">
        {state.isInitializing ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            Loading Browser-Automation...
          </div>
        ) : (
          <>
            {activeTab === 'dashboard' && (
              <DashboardPage
                pageContext={state.pageContext}
                problem={activeProblem}
                selectedLanguage={selectedLanguage}
                workspaceCode={workspaceCode}
                connectionStatus={state.connectionStatus}
                geminiStatus={state.geminiStatus}
                browserTabs={state.browserTabs}
                selectedTargetTabId={state.selectedTargetTabId}
                agentState={state.agentState}
                isReadingPage={state.isReadingPage}
                isGenerating={state.isGenerating}
                onSelectTargetTab={state.setSelectedTargetTabId}
                onRefreshTabs={state.refreshBrowserTabs}
                onCheckGemini={state.refreshGeminiStatus}
                onOpenGeminiTab={state.openGeminiTab}
                onOpenAgentMd={() => setActiveTab('agentmd')}
                onStartAgentTask={state.startAgentTask}
                onPauseAgent={state.pauseAgent}
                onResumeAgent={state.resumeAgent}
                onStopAgent={state.stopAgent}
                onRetryAgent={state.retryAgent}
                onClearAgentSession={state.clearAgentSession}
                onResolveApproval={state.resolveAgentApproval}
                onResolveContextPreview={state.resolveAgentContextPreview}
                onResolveProviderFallback={state.resolveAgentProviderFallback}
                onReadProblem={async () => {
                  await state.refreshPageContext(true);
                }}
                onSelectLanguage={state.setLanguage}
                onSaveProblem={state.updateProblemDetails}
                onGenerateSolution={handleGenerateSolution}
                onExplainSolution={handleExplainSolution}
                onRunDebug={async (params) => {
                  setActiveTab('chat');
                  await state.runAIAction({
                    task: 'debug',
                    userDisplayText: `Debug ${selectedLanguage} code`,
                    ...params,
                  });
                }}
                onPullEditorCode={state.readCodeFromPageEditor}
                onRefreshExecutionOutput={state.refreshExecutionOutput}
                onGrantSitePermission={async (overrideUrl?: string) => {
                  const targetUrl =
                    overrideUrl ??
                    state.agentState?.permissionRequiredUrl ??
                    state.pageContext?.url;
                  if (targetUrl) {
                    const granted = await requestOriginPermission(targetUrl);
                    if (granted) {
                      await state.refreshPageContext(true);
                      if (state.agentState?.permissionRequiredUrl) {
                        await state.retryAgent();
                      }
                    }
                  }
                }}
                onTestConnection={async () => {
                  await state.testConnection();
                }}
                theme={theme}
              />
            )}

            {activeTab === 'agentmd' && (
              <AgentMdPage
                markdown={state.agentMd}
                parsed={state.parsedAgentMd}
                onSaveMarkdown={state.saveAgentMdText}
                onResetDefault={state.resetDefaultAgentMd}
                theme={theme}
              />
            )}

            {activeTab === 'chat' && (
              <ChatPage
                messages={activeSession?.messages ?? []}
                problem={activeProblem}
                selectedLanguage={selectedLanguage}
                isGenerating={state.isGenerating}
                onSendMessage={async (text) => {
                  await state.runAIAction({
                    task: 'chat',
                    userDisplayText: text,
                    prompt: text,
                  });
                }}
                onRegenerateLast={handleRegenerateLast}
                onStopGeneration={state.stopGeneration}
                onOpenCodeInWorkspace={(code) => {
                  void state.setWorkspaceCode(code);
                  setActiveTab('workspace');
                }}
                theme={theme}
              />
            )}

            {activeTab === 'workspace' && (
              <WorkspacePage
                code={workspaceCode}
                language={selectedLanguage}
                problem={activeProblem}
                editorDetection={state.pageContext?.editor ?? null}
                isGenerating={state.isGenerating}
                onChangeCode={(code) => void state.setWorkspaceCode(code)}
                onSelectLanguage={state.setLanguage}
                onPullFromPage={state.readCodeFromPageEditor}
                onInsertToPage={async () => {
                  await state.insertWorkspaceCodeToPage();
                }}
                onRegenerateSolution={handleGenerateSolution}
                onExplainCode={handleExplainSolution}
                onOpenDebug={() => setActiveTab('dashboard')}
                theme={theme}
              />
            )}

            {activeTab === 'history' && (
              <HistoryPage
                agentHistory={state.agentHistory}
                sessions={state.sessions}
                activeSessionId={activeSession?.id ?? null}
                recentProblems={state.recentProblems}
                onSelectSession={async (id) => {
                  await state.selectSession(id);
                  setActiveTab('chat');
                }}
                onDeleteSession={state.removeSessionById}
                onLoadProblemIntoNewSession={async (prob) => {
                  await state.startNewSession(prob);
                  setActiveTab('dashboard');
                }}
                theme={theme}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsPage
                settings={state.settings}
                connectionStatus={state.connectionStatus}
                geminiStatus={state.geminiStatus}
                browserTabs={state.browserTabs}
                pageContext={state.pageContext}
                sessions={state.sessions}
                recentProblemCount={state.recentProblems.length}
                localAgentLogs={state.localAgentLogs}
                onSaveSettings={state.updateSettingsAndSave}
                onDiscoverModels={state.discoverModels}
                onOpenGeminiTab={state.openGeminiTab}
                onClearHistory={state.clearHistory}
                theme={theme}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
