
import cron from 'node-cron';
const dailyCleanupTask = cron.schedule(
  '0 2 * * *',
  async () => {
    console.log('Running daily cleanup task...');
    // Call your database cleanup, email service, or report generator here
    try {
      // Example cleanup logic
      console.log('Performing cleanup operations...');
      
    } catch (error) {
      console.error('Error during daily cleanup task:', error);
    }
  },
  {
    timezone: 'Asia/Kuala_Lumpur',
  }
);

export function startCronJobs() {
  console.log('Starting cron jobs...');
  dailyCleanupTask.start();
  console.log('Cron jobs started successfully.');
}