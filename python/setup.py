import re
from pathlib import Path

from setuptools import setup, find_packages

# Single source of the version: dock/_version.py (not imported, so setup
# does not need the package's dependencies installed).
VERSION = re.search(
    r'__version__ = "([^"]+)"',
    (Path(__file__).parent / "dock" / "_version.py").read_text(encoding="utf-8"),
).group(1)

setup(
    name="dock-sdk",
    version=VERSION,
    description="Official Python SDK for the Dock public API v1",
    long_description=open("README.md", encoding="utf-8").read(),
    long_description_content_type="text/markdown",
    url="https://bayanddock.com/docs",
    author="Dock Engineering",
    author_email="hello@bayanddock.com",
    license="MIT",
    packages=find_packages(exclude=["tests*"]),
    python_requires=">=3.8",
    install_requires=[
        "requests>=2.28.0",
    ],
    extras_require={
        "dev": [
            "pytest>=7.0",
            "pytest-mock>=3.10",
            "responses>=0.23",
            "black",
            "ruff",
            "mypy",
            "types-requests",
        ]
    },
    classifiers=[
        "Development Status :: 5 - Production/Stable",
        "Intended Audience :: Developers",
        "Topic :: Software Development :: Libraries :: Python Modules",
        "Programming Language :: Python :: 3",
        "Programming Language :: Python :: 3.8",
        "Programming Language :: Python :: 3.9",
        "Programming Language :: Python :: 3.10",
        "Programming Language :: Python :: 3.11",
        "Programming Language :: Python :: 3.12",
        "Programming Language :: Python :: 3.13",
        "License :: OSI Approved :: MIT License",
        "Operating System :: OS Independent",
    ],
    keywords="dock delivery logistics nigeria api sdk",
    project_urls={
        "Documentation": "https://bayanddock.com/docs/sdks#python",
        "Source": "https://github.com/laurells/dock-sdks/tree/main/python",
    },
)
