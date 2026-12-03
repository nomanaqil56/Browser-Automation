import { useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { requestOriginPermission } from '@/background/permissions';
import { Header, type SidePanelTabId } from './components/Header';
import { useExtensionState } from './hooks/useExtensionState';
import { AgentMdPage } from './pages/AgentMdPage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { WorkspacePage } from './pages/WorkspacePage';

export function App() {
  const [activeTab, setActiveTab] = useState<SidePanelTabId>('agent');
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
    await state.runAIAction({
      task: 'explain',
      userDisplayText: `Explain current ${selectedLanguage} code`,
      code: workspaceCode,
    });
    setActiveTab('agent');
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
        isDark ? 'bg-zinc-950 text-zinc-100' : 'bg-zinc-50 text-zinc-950'
      }`}
    >
      <Header
        connectionStatus={state.connectionStatus}
        agentStatus={state.agentState?.status ?? null}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewConversation={() => {
          void state.clearAgentSession().catch(() => undefined);
          void state.startNewSession().then(() => setActiveTab('agent'));
        }}
        onOpenSettings={() =>
          setActiveTab((prev) => (prev === 'settings' ? 'agent' : 'settings'))
        }
        onRetestConnection={() => {
          void state.testConnection();
          void state.refreshGeminiStatus();
          void state.detectProviders();
        }}
        onEmergencyStop={() => void state.stopAgent()}
        theme={theme}
      />

      {state.errorBanner && (
        <div
          role="alert"
          className={`shrink-0 mx-3.5 mt-2 flex items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
            isDark
              ? 'border-zinc-600 bg-zinc-900 text-zinc-100'
              : 'border-zinc-400 bg-white text-zinc-900'
          }`}
        >
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="break-words">{state.errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => state.setErrorBanner(null)}
            aria-label="Dismiss error"
            className={`shrink-0 rounded p-0.5 ${
              isDark ? 'hover:bg-zinc-800' : 'hover:bg-zinc-100'
            }`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {state.statusNotice && (
        <div
          className={`shrink-0 mx-3.5 mt-2 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
            isDark
              ? 'border-zinc-700 bg-zinc-900 text-zinc-200'
              : 'border-zinc-300 bg-white text-zinc-800'
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{state.statusNotice}</span>
        </div>
      )}

      <main className="flex-1 min-h-0 overflow-y-auto">
        {state.isInitializing ? (
          <div className={`flex h-full items-center justify-center text-xs ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>
            Initializing Browser-Automation...
          </div>
        ) : (
          <>
            {activeTab === 'agent' && (
              <DashboardPage
                pageContext={state.pageContext}
                problem={activeProblem}
                selectedLanguage={selectedLanguage}
                workspaceCode={workspaceCode}
                chatMessages={activeSession?.messages ?? []}
                connectionStatus={state.connectionStatus}
                geminiStatus={state.geminiStatus}
                companionStatus={state.companionStatus}
                providerAvailability={state.providerAvailability}
                browserTabs={state.browserTabs}
                selectedTargetTabId={state.selectedTargetTabId}
                agentState={state.agentState}
                isReadingPage={state.isReadingPage}
                isGenerating={state.isGenerating}
                onSelectTargetTab={state.setSelectedTargetTabId}
                onRefreshTabs={state.refreshBrowserTabs}
                onCheckGemini={state.refreshGeminiStatus}
                onOpenGeminiTab={state.openGeminiTab}
                onSwitchToLocalProvider={state.switchToLocalProvider}
                onOpenAgentMd={() => setActiveTab('agentmd')}
                onStartAgentTask={state.startAgentTask}
                onSendChatMessage={async (text) => {
                  await state.runAIAction({
                    task: 'chat',
                    userDisplayText: text,
                    prompt: text,
                  });
                }}
                onRegenerateChat={handleRegenerateLast}
                onStopChatGeneration={state.stopGeneration}
                onOpenCodeInWorkspace={(code) => {
                  void state.setWorkspaceCode(code);
                  setActiveTab('workspace');
                }}
                onPauseAgent={state.pauseAgent}
                onResumeAgent={state.resumeAgent}
                onStopAgent={state.stopAgent}
                onRetryAgent={state.retryAgent}
                onClearAgentSession={state.clearAgentSession}
                onResolveApproval={state.resolveAgentApproval}
                onResolveContextPreview={state.resolveAgentContextPreview}
                onResolveProviderFallback={state.resolveAgentProviderFallback}
                onSubmitUserInput={state.submitAgentUserInput}
                onRefreshCompanion={state.refreshCompanionStatus}
                onReadProblem={async () => {
                  await state.refreshPageContext(true);
                }}
                onSelectLanguage={state.setLanguage}
                onSaveProblem={state.updateProblemDetails}
                onGenerateSolution={handleGenerateSolution}
                onExplainSolution={handleExplainSolution}
                onRunDebug={async (params) => {
                  await state.runAIAction({
                    task: 'debug',
                    userDisplayText: `Debug ${selectedLanguage} code`,
                    ...params,
                  });
                  setActiveTab('agent');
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
                onOpenDebug={() => setActiveTab('agent')}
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
                  setActiveTab('agent');
                }}
                onDeleteSession={state.removeSessionById}
                onLoadProblemIntoNewSession={async (prob) => {
                  await state.startNewSession(prob);
                  setActiveTab('agent');
                }}
                theme={theme}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsPage
                settings={state.settings}
                connectionStatus={state.connectionStatus}
                geminiStatus={state.geminiStatus}
                companionStatus={state.companionStatus}
                providerAvailability={state.providerAvailability}
                browserTabs={state.browserTabs}
                pageContext={state.pageContext}
                sessions={state.sessions}
                recentProblemCount={state.recentProblems.length}
                localAgentLogs={state.localAgentLogs}
                onSaveSettings={state.updateSettingsAndSave}
                onDiscoverModels={state.discoverModels}
                onOpenGeminiTab={state.openGeminiTab}
                onRefreshCompanion={state.refreshCompanionStatus}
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
