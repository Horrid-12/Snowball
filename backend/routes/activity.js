import express from 'express';
import { supabase as serviceDb } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

// daily_productivity and activity_logs are backend-only tables without anon/authenticated RLS policies.
// All queries in this router are explicitly scoped to req.user.id.
const getDb = () => serviceDb;
import { getTodayWithOffset, getPastDateWithOffset } from '../utils.js';
import { backfillDailyProductivity, finalizeDailyProductivity } from '../utils/productivityScore.js';

const router = express.Router();

router.use(requireAuth);

// GET aggregated activity for heatmap (last 365 days)
router.get('/heatmap', async (req, res, next) => {
    try {
        const startDate = await getPastDateWithOffset(req.user.id, 365);

        let { data: snapshots, error } = await getDb(req)
            .from('daily_productivity')
            .select('date, score, is_final')
            .eq('user_id', req.user.id)
            .gte('date', startDate)
            .order('date', { ascending: true });

        // Migration not applied yet: fall back to the base columns.
        if (error && error.code === '42703') {
            const fallback = await getDb(req)
                .from('daily_productivity')
                .select('date, score')
                .eq('user_id', req.user.id)
                .gte('date', startDate)
                .order('date', { ascending: true });
            snapshots = fallback.data;
            error = fallback.error;
        }

        if (error) throw error;

        const results = (snapshots || []).map(snapshot => ({
            date: snapshot.date,
            totalScore: snapshot.score || 0,
            isFinal: Boolean(snapshot.is_final)
        }));

        res.json(results);
    } catch (err) {
        next(err);
    }
});

// GET paginated activity history 
router.get('/history', async (req, res, next) => {
    try {
        const { data: snapshots, error } = await getDb(req)
            .from('daily_productivity')
            .select('*')
            .eq('user_id', req.user.id)
            .order('date', { ascending: false })
            .limit(100);

        if (error) throw error;
        res.json((snapshots || []).map(snapshot => ({
            id: `${snapshot.user_id}-${snapshot.date}`,
            date: snapshot.date,
            score: snapshot.score || 0,
            tasks: snapshot.tasks_completed || 0,
            habits: snapshot.habits_completed || 0,
            tasksAllocated: snapshot.tasks_allocated || 0,
            tasksCompleted: snapshot.tasks_completed || 0,
            hoursAllocated: snapshot.hours_allocated || 0,
            hoursTaken: snapshot.hours_taken || 0,
            habitsAllocated: snapshot.habits_allocated || 0,
            habitsCompleted: snapshot.habits_completed || 0,
            isFinal: Boolean(snapshot.is_final)
        })));
    } catch (err) {
        next(err);
    }
});

// GET today's stored productivity snapshot (used by the header as a floor).
router.get('/today', async (req, res, next) => {
    try {
        const today = await getTodayWithOffset(req.user.id);
        let { data, error } = await getDb(req)
            .from('daily_productivity')
            .select('date, score, is_final')
            .eq('user_id', req.user.id)
            .eq('date', today)
            .maybeSingle();

        if (error && error.code === '42703') {
            const fallback = await getDb(req)
                .from('daily_productivity')
                .select('date, score')
                .eq('user_id', req.user.id)
                .eq('date', today)
                .maybeSingle();
            data = fallback.data;
            error = fallback.error;
        }

        if (error) throw error;
        res.json(data ? {
            date: data.date,
            score: data.score || 0,
            isFinal: Boolean(data.is_final)
        } : null);
    } catch (err) {
        next(err);
    }
});

// Lock in the current score as the day's final productivity snapshot.
// Called before clearing tasks so the deletion does not zero the heatmap.
router.post('/finalize', async (req, res, next) => {
    try {
        const snapshot = await finalizeDailyProductivity(req.user.id, { score: req.body?.score });
        res.json(snapshot);
    } catch (err) {
        next(err);
    }
});

router.post('/backfill', async (req, res, next) => {
    try {
        const result = await backfillDailyProductivity(req.user.id);
        res.json({ success: true, ...result });
    } catch (err) {
        next(err);
    }
});

// GET lifetime stats for XP calculation
router.get('/stats', async (req, res, next) => {
    try {
        const db = getDb(req);

        const tasksPromise = db
            .from('tasks')
            .select('tasks_completed, tasks_allocated')
            .eq('user_id', req.user.id);

        const habitsPromise = (async () => {
            const { data: userHabits, error: fetchHabitsError } = await db
                .from('habits')
                .select('id')
                .eq('user_id', req.user.id);

            if (fetchHabitsError) throw fetchHabitsError;

            const habitIds = (userHabits || []).map(h => h.id);
            if (habitIds.length === 0) return 0;

            const { count, error: habitsError } = await db
                .from('habit_logs')
                .select('id', { count: 'exact', head: true })
                .in('habit_id', habitIds);

            if (habitsError) throw habitsError;
            return count || 0;
        })();

        const logsPromise = db
            .from('activity_logs')
            .select('score')
            .eq('user_id', req.user.id);

        const [
            { data: tasks, error: tasksError },
            completedHabits,
            { data: logs, error: logsError }
        ] = await Promise.all([tasksPromise, habitsPromise, logsPromise]);

        if (tasksError) throw tasksError;
        if (logsError) throw logsError;

        const completedTasks = (tasks || []).filter((task) => {
            const allocated = Number(task?.tasks_allocated || 0);
            const completed = Number(task?.tasks_completed || 0);
            return allocated > 0 && completed >= allocated;
        }).length;

        const totalScore = (logs || []).reduce((sum, log) => sum + (log.score || 0), 0);

        res.json({
            completedTasks,
            completedHabits: completedHabits || 0,
            totalActivityScore: totalScore
        });
    } catch (err) {
        next(err);
    }
});

/**
 * Shared function to log activity
 */
export const logActivity = async (userId, type, referenceId, score = 1.0) => {
    try {
        const today = await getTodayWithOffset(userId);

        await serviceDb
            .from('activity_logs')
            .insert([{
                user_id: userId,
                type,
                reference_id: referenceId,
                score,
                date: today
            }]);
    } catch (err) {
        console.error('Failed to log activity:', err);
    }
};

router.post('/log', async (req, res, next) => {
    try {
        const { type, referenceId, score } = req.body;
        await logActivity(req.user.id, type, referenceId, score);
        res.json({ success: true });
    } catch (err) {
        next(err);
    }
});

export default router;
