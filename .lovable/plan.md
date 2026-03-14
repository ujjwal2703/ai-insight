

## CSV File Upload App

A simple, focused CSV upload interface connected to your existing Supabase backend.

### Upload Page
- Clean, centered upload area with a file input that accepts only `.csv` files
- An "Upload" button that becomes disabled during the upload process
- A loading spinner/indicator shown while the file is being uploaded

### Upload Flow
1. User selects a `.csv` file
2. Clicks "Upload" → button disables, loading indicator appears
3. File is uploaded to the existing `csv-uploads` Supabase Storage bucket
4. On success: the public URL is retrieved, a row is inserted into the existing `uploads` table (`file_url`, `status: 'pending'`, `created_at`), and a success toast is shown
5. On failure: an error toast is shown with the error message

### Technical Notes
- Uses your already-linked Supabase project — no new buckets, tables, or projects created
- Supabase client configured via existing connection
- File input restricted to `.csv` via the `accept` attribute
- Toast notifications via the existing sonner/toast setup

