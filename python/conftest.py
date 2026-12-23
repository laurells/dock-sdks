"""Makes ``dock`` importable in tests however pytest is invoked.

pytest puts this file's directory (the SDK root) on ``sys.path``, so
``python -m pytest python/tests`` works from the repository root as well as
``python -m pytest tests`` from here.
"""
