import assert from 'node:assert';
import {
    cardsFromModules,
    createInitialOnboardingState,
    diffOwnedSubjects,
    getNextPhaseId,
    getPreviousPhaseId,
    isOnboardingComplete,
    markPhaseCompleted,
    markPhaseSkipped,
    modulesFromCards,
    normalizeOnboardingState,
    phaseStatus,
    recommendedModulesForPurposes,
    shouldAutoOpenOnboarding,
    shouldOfferResume,
    summarizeWorkspace,
    validateOnboardingState
} from '../frontend/src/onboarding/OnboardingConfig.js';

console.log('--- TEST SUITE: First-time onboarding state ---\n');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('initial state requires setup and opens automatically', () => {
    const state = createInitialOnboardingState(new Date('2026-01-01T00:00:00Z'));
    assert.equal(state.required, true);
    assert.equal(state.status, 'in_progress');
    assert.equal(state.currentPhase, 'profile');
    assert.equal(shouldAutoOpenOnboarding(state), true);
    assert.equal(isOnboardingComplete(state), false);
});

test('minimal backend-seeded OAuth onboarding shape auto-opens', () => {
    // Exact shape written by seedOnboardingForNewAccount for Google/GitHub
    // sign-ups: no profile/workspace/study sections at all.
    const seeded = normalizeOnboardingState({
        version: 1,
        required: true,
        status: 'in_progress',
        startedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        completedAt: null,
        pausedAt: null,
        currentPhase: 'profile',
        completedPhases: [],
        skippedPhases: []
    });
    assert.equal(seeded.required, true);
    assert.equal(seeded.status, 'in_progress');
    assert.equal(shouldAutoOpenOnboarding(seeded), true);
    assert.equal(shouldOfferResume(seeded), true);
});

test('normalization clamps values and drops unknown options', () => {
    const state = normalizeOnboardingState({
        status: 'nonsense',
        currentPhase: 'nowhere',
        purposes: ['study', 'study', 'made-up'],
        study: { targetMinutes: 999, subjects: ['Math', 'math', ' Physics '] },
        workspace: { defaultTaskSort: 'sideways' },
        productivity: {
            defaultPriority: 'Urgent',
            defaultRecurring: 'hourly',
            defaultTags: [' College ', 'college', '']
        },
        completedPhases: ['profile', 'bogus']
    });

    assert.equal(state.status, 'in_progress');
    assert.equal(state.currentPhase, 'profile');
    assert.deepEqual(state.purposes, ['study']);
    assert.equal(state.study.targetMinutes, 240);
    assert.deepEqual(state.study.subjects, ['Math', 'Physics', 'College']);
    assert.deepEqual(state.workspace.subjects, ['Math', 'Physics', 'College']);
    assert.deepEqual(state.workspace.categories, ['Math', 'Physics', 'College']);
    assert.equal(state.profile.timezoneOffsetMinutes, null);
    assert.equal(state.workspace.defaultTaskSort, 'day');
    assert.equal(state.productivity.defaultPriority, 'Medium');
    assert.equal(state.productivity.defaultRecurring, 'none');
    assert.deepEqual(state.productivity.defaultTags, ['College']);
    assert.deepEqual(state.completedPhases, ['profile']);
});

test('required phases must be valid before launch', () => {
    const state = createInitialOnboardingState();
    const empty = validateOnboardingState(state);
    assert.equal(empty.valid, false);
    assert.ok(empty.errors.profile);

    const valid = normalizeOnboardingState({
        ...state,
        purposes: ['study'],
        workspace: {
            ...state.workspace,
            modules: { ...state.workspace.modules, tasks: true },
            dashboardCards: { ...state.workspace.dashboardCards, tasks: true }
        }
    });
    assert.equal(validateOnboardingState(valid).valid, true);
});

test('workspace validation rejects a setup with every module off', () => {
    const state = normalizeOnboardingState({
        ...createInitialOnboardingState(),
        purposes: ['study'],
        workspace: {
            modules: Object.fromEntries(
                Object.keys(createInitialOnboardingState().workspace.modules).map((id) => [id, false])
            ),
            dashboardCards: Object.fromEntries(
                Object.keys(createInitialOnboardingState().workspace.dashboardCards).map((id) => [id, false])
            )
        }
    });
    const result = validateOnboardingState(state);
    assert.equal(result.valid, false);
    assert.ok(result.errors.workspace);
});

test('phase completion and skipping stay in sync', () => {
    let state = createInitialOnboardingState();
    state = markPhaseCompleted(state, 'profile');
    assert.equal(phaseStatus(state, 'profile'), 'complete');
    state = markPhaseSkipped(state, 'appearance');
    assert.equal(phaseStatus(state, 'appearance'), 'skipped');
    state = markPhaseCompleted(state, 'appearance');
    assert.equal(phaseStatus(state, 'appearance'), 'complete');
    assert.equal(state.skippedPhases.includes('appearance'), false);
});

test('paused setups offer resume but never auto-open', () => {
    const paused = normalizeOnboardingState({
        ...createInitialOnboardingState(),
        status: 'paused',
        pausedAt: new Date().toISOString()
    });
    assert.equal(shouldAutoOpenOnboarding(paused), false);
    assert.equal(shouldOfferResume(paused), true);

    const complete = normalizeOnboardingState({ ...paused, status: 'completed' });
    assert.equal(shouldOfferResume(complete), false);
    assert.equal(shouldAutoOpenOnboarding(complete), false);
});

test('module and card toggles map in both directions', () => {
    const modules = recommendedModulesForPurposes(['study']);
    assert.equal(modules.study, true);
    assert.equal(modules.tasks, true);
    assert.equal(modules.habits, false);

    const cards = cardsFromModules({ ...modules, tasks: false });
    assert.equal(cards.tasks, false);
    assert.equal(cards.timer, true);

    const mappedBack = modulesFromCards(cards);
    assert.equal(mappedBack.tasks, false);
    assert.equal(mappedBack.study, true);
});

test('phase navigation stops at both ends', () => {
    assert.equal(getPreviousPhaseId('profile'), 'profile');
    assert.equal(getNextPhaseId('profile'), 'workspace');
    assert.equal(getNextPhaseId('review'), 'review');
});

test('legacy subject/category/tag lists merge into one unified tag list', () => {
    const state = normalizeOnboardingState({
        workspace: { subjects: ['Math'], categories: ['College'] },
        study: { subjects: ['Physics'] },
        productivity: { defaultTags: ['Personal'] }
    });
    const unified = ['Math', 'College', 'Physics', 'Personal'];
    assert.deepEqual(state.workspace.subjects, unified);
    assert.deepEqual(state.workspace.categories, unified);
    assert.deepEqual(state.study.subjects, unified);
    // Pre-fill selection stays a subset: only the originally chosen default.
    assert.deepEqual(state.productivity.defaultTags, ['Personal']);
});

test('default pre-fill tag is exactly one whenever tags exist', () => {
    const many = normalizeOnboardingState({
        workspace: { subjects: ['Math', 'Physics'] },
        productivity: { defaultTags: ['Physics', 'Math'] }
    });
    assert.deepEqual(many.productivity.defaultTags, ['Physics']);

    const noneSelected = normalizeOnboardingState({
        workspace: { subjects: ['Math', 'Physics'] },
        productivity: { defaultTags: [] }
    });
    assert.deepEqual(noneSelected.productivity.defaultTags, ['Math']);

    const noTags = normalizeOnboardingState({ productivity: { defaultTags: ['Math'] } });
    // Legacy defaultTags merge into the unified list, so this becomes the one default.
    assert.deepEqual(noTags.productivity.defaultTags, ['Math']);
});

test('owned-subject diff prunes removed setup tags but keeps timer-added ones', () => {
    const { subjects, removed } = diffOwnedSubjects(
        ['Minecraft', 'Youtube', 'Personal'],
        ['Personal'],
        ['Minecraft', 'Personal', 'Youtube', 'TimerAdded']
    );
    assert.deepEqual(subjects, ['Personal', 'TimerAdded']);
    assert.deepEqual(removed, ['Minecraft', 'Youtube']);

    const firstApply = diffOwnedSubjects([], ['Math'], ['PreExisting']);
    assert.deepEqual(firstApply.subjects, ['PreExisting', 'Math']);
    assert.deepEqual(firstApply.removed, []);
});

test('summary reflects the normalized workspace', () => {
    const state = normalizeOnboardingState({
        ...createInitialOnboardingState(),
        purposes: ['study'],
        study: { targetMinutes: 45, subjects: ['Calculus'] },
        workspace: { modules: { tasks: true, study: true }, dashboardCards: { tasks: true, timer: true } }
    });
    const summary = summarizeWorkspace(state);
    assert.equal(summary.targetMinutes, 45);
    assert.deepEqual(summary.subjects, ['Calculus']);
    assert.deepEqual(summary.tags, ['Calculus']);
    assert.ok(summary.modules.includes('Task management'));
    assert.ok(summary.modules.includes('Study planner'));
});

let failed = 0;
for (const { name, fn } of tests) {
    try {
        fn();
        console.log(`PASS ${name}`);
    } catch (error) {
        failed += 1;
        console.error(`FAIL ${name}`);
        console.error(error);
    }
}

console.log(`\n${tests.length - failed}/${tests.length} tests passed.`);
if (failed > 0) process.exit(1);
